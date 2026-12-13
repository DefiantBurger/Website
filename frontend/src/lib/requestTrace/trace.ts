// Turns the browser's Navigation and Resource Timing entries into the path each request
// took (Cloudflare, the tunnel, Nginx, Flask), for the footer's "How this page got here"
// panel and the shell's `traceroute`. Plain module so it's unit-testable.
//
// The metrics come from Server-Timing headers: Flask adds `app` and Nginx adds `nginx`,
// `served` (when it answered) and `edge` (the CF-Ray, ending in the Cloudflare location);
// see infrastructure/vm/nginx.conf.tftpl. Cloudflare caches those headers along with an
// asset, so an old `served` time means the visitor got Cloudflare's copy.
import { coloLabel } from './colos';

/** The parts of a PerformanceResourceTiming (or navigation entry) this module reads. */
export type TimingEntry = {
  name: string;
  entryType: string;
  startTime: number;
  requestStart: number;
  responseStart: number;
  responseEnd: number;
  transferSize: number;
  decodedBodySize: number;
  serverTiming: readonly { name: string; duration: number; description: string }[];
};

export type TraceContext = {
  /** The page's origin; requests elsewhere (map tiles) are `external`. */
  origin: string;
  /** performance.timeOrigin: turns entry times into wall-clock times. */
  timeOrigin: number;
};

export type Kind = 'document' | 'asset' | 'api' | 'external';
/** Where the response came from: the furthest any request got is `origin`. */
export type Source = 'browser-cache' | 'edge-cache' | 'origin' | 'unknown' | 'external';
export type HopId = 'cloudflare' | 'tunnel' | 'nginx' | 'flask' | 'external';
export type Hop = { id: HopId; label: string };
export type Segment = { label: string; ms: number };

export type Trace = {
  /** Path and query for this origin, the full URL elsewhere. */
  path: string;
  kind: Kind;
  source: Source;
  /** After "you": empty when the browser answered from its own cache. */
  hops: Hop[];
  /** Request start to last byte. */
  total: number;
  /** Where that time went, when the headers say. */
  segments: Segment[];
  /** For `edge-cache`: how long ago Nginx last sent this file to Cloudflare. */
  originAgeMs?: number;
  startTime: number;
};

// Above this, a `served` time is from an earlier request, not this one. Far longer than
// any response takes, and the clock offset below absorbs a skewed visitor clock.
const STALE_AFTER_MS = 30_000;

function metric(entry: TimingEntry, name: string) {
  return entry.serverTiming.find((m) => m.name === name);
}

/** Seconds since the epoch ("1734100000.123") in a metric's description, as ms. */
function servedAt(entry: TimingEntry): number | undefined {
  const seconds = Number.parseFloat(metric(entry, 'served')?.description ?? '');
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

function edgeCode(entry: TimingEntry): string | undefined {
  return /-([A-Z]{3})$/.exec(metric(entry, 'edge')?.description ?? '')?.[1];
}

function kindOf(entry: TimingEntry, url: URL, origin: string): Kind {
  if (entry.entryType === 'navigation') {
    return 'document';
  }
  if (url.origin !== origin) {
    return 'external';
  }
  return url.pathname.startsWith('/api/') ? 'api' : 'asset';
}

/**
 * Server clock minus visitor clock, from the document: HTML is never cached, so its
 * `served` time is from this page load. 0 when the document has no metric.
 */
function clockOffset(entries: TimingEntry[], timeOrigin: number): number {
  const doc = entries.find((e) => e.entryType === 'navigation');
  const served = doc && servedAt(doc);
  return doc && served !== undefined ? served - (timeOrigin + doc.responseStart) : 0;
}

/** The location of the latest request that reached the VM; cached copies carry an old one. */
function currentEdge(entries: TimingEntry[], isFresh: (e: TimingEntry) => boolean) {
  const fresh = entries.filter((e) => edgeCode(e) && isFresh(e));
  return fresh.length > 0 ? edgeCode(fresh[fresh.length - 1]) : undefined;
}

export function traceRequests(entries: TimingEntry[], ctx: TraceContext): Trace[] {
  const offset = clockOffset(entries, ctx.timeOrigin);
  const ageOf = (e: TimingEntry) => {
    const served = servedAt(e);
    return served === undefined ? undefined : ctx.timeOrigin + e.responseStart + offset - served;
  };
  const isFresh = (e: TimingEntry) => (ageOf(e) ?? Infinity) <= STALE_AFTER_MS;
  const edge = currentEdge(entries, isFresh);
  const cloudflare: Hop = {
    id: 'cloudflare',
    label: edge ? `Cloudflare ${coloLabel(edge)}` : 'Cloudflare',
  };

  return entries.map((entry) => {
    const url = new URL(entry.name, ctx.origin);
    const kind = kindOf(entry, url, ctx.origin);
    const trace: Trace = {
      path: kind === 'external' ? url.href : url.pathname + url.search,
      kind,
      source: 'unknown',
      hops: [],
      total: Math.max(0, entry.responseEnd - entry.startTime),
      segments: [],
      startTime: entry.startTime,
    };

    if (kind === 'external') {
      // Cross-origin timing is opaque without Timing-Allow-Origin, so there's nothing to split.
      return { ...trace, source: 'external', hops: [{ id: 'external', label: url.host }] };
    }
    // Nothing went over the network, but the body is there: the browser's own cache.
    if (entry.transferSize === 0 && entry.decodedBodySize > 0) {
      return { ...trace, source: 'browser-cache' };
    }

    const age = ageOf(entry);
    if (age !== undefined && age > STALE_AFTER_MS) {
      return { ...trace, source: 'edge-cache', hops: [cloudflare], originAgeMs: age };
    }

    const nginx = metric(entry, 'nginx')?.duration;
    const app = metric(entry, 'app')?.duration;
    const requestStart = entry.requestStart || entry.startTime;
    const waited = Math.max(0, entry.responseStart - requestStart);
    const download: Segment = {
      label: 'download',
      ms: Math.max(0, entry.responseEnd - entry.responseStart),
    };

    if (nginx === undefined) {
      return trace;
    }

    const hops: Hop[] = [
      cloudflare,
      { id: 'tunnel', label: 'tunnel' },
      { id: 'nginx', label: 'Nginx' },
    ];
    // Lumped together: nothing reports when the request left Cloudflare.
    const segments: Segment[] = [{ label: 'Cloudflare + tunnel', ms: Math.max(0, waited - nginx) }];
    // No `app` on an API response means Nginx answered itself (a 429, or Flask down).
    if (app !== undefined) {
      hops.push({ id: 'flask', label: 'Flask' });
      segments.push({ label: 'Nginx', ms: Math.max(0, nginx - app) }, { label: 'Flask', ms: app });
    } else {
      segments.push({ label: 'Nginx', ms: nginx });
    }
    segments.push(download);
    return { ...trace, source: 'origin', hops, segments };
  });
}

/** Requests since the current page mounted, and the document and assets from before it. */
export function splitByNavigation(
  traces: Trace[],
  navigatedAt: number,
): { current: Trace[]; earlier: Trace[] } {
  return {
    current: traces.filter((t) => t.startTime >= navigatedAt),
    earlier: traces.filter(
      (t) => t.startTime < navigatedAt && (t.kind === 'document' || t.kind === 'asset'),
    ),
  };
}

/** Where a response came from, short enough for the panel's rows. */
export const SOURCE_LABELS: Record<Source, string> = {
  'browser-cache': 'browser cache',
  'edge-cache': 'Cloudflare cache',
  'origin': 'VM',
  'unknown': 'no data',
  'external': 'other site',
};

/** "14: 12 Cloudflare cache · 2 browser cache", for a row labeled "files". */
export function summarize(traces: Trace[]): string {
  const counts = new Map<Source, number>();
  for (const t of traces) {
    counts.set(t.source, (counts.get(t.source) ?? 0) + 1);
  }
  const parts = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([source, n]) => `${n} ${SOURCE_LABELS[source]}`);
  return `${traces.length}: ${parts.join(' · ')}`;
}

export interface SiteSummary {
  host: string;
  count: number;
  /** "40 ms", or "12–140 ms" across several requests. */
  time: string;
}

/** Requests to other sites, one entry per host, busiest first. Map pages fetch dozens of tiles. */
export function bySite(traces: Trace[]): SiteSummary[] {
  const groups = new Map<string, number[]>();
  for (const t of traces) {
    const host = t.hops[0]?.label ?? new URL(t.path).host;
    groups.set(host, [...(groups.get(host) ?? []), t.total]);
  }
  return [...groups]
    .map(([host, times]) => {
      const min = Math.min(...times);
      const max = Math.max(...times);
      const time =
        formatMs(min) === formatMs(max)
          ? formatMs(min)
          : `${formatMs(min).replace(' ms', '')}–${formatMs(max)}`;
      return { host, count: times.length, time };
    })
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

export function formatMs(ms: number): string {
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}

export function formatAge(ms: number): string {
  const s = ms / 1000;
  if (s < 60) {
    return `${Math.round(s)} s`;
  }
  if (s < 3600) {
    return `${Math.round(s / 60)} min`;
  }
  if (s < 86400) {
    return `${Math.round(s / 3600)} h`;
  }
  return `${Math.round(s / 86400)} d`;
}

/** The hop chain after "you", or where the browser answered from. */
export function routeText(trace: Trace): string {
  if (trace.source === 'browser-cache') {
    return 'you (browser cache)';
  }
  if (trace.hops.length === 0) {
    return 'you → ?';
  }
  return ['you', ...trace.hops.map((h) => h.label)].join(' → ');
}

/** Second line under a request: the time split, or the cache's age. */
export function detailText(trace: Trace): string {
  if (trace.source === 'edge-cache' && trace.originAgeMs !== undefined) {
    return `Cloudflare's copy; the VM last sent it ${formatAge(trace.originAgeMs)} ago`;
  }
  if (trace.source === 'unknown') {
    return 'no Server-Timing headers on this response';
  }
  return trace.segments.map((s) => `${formatMs(s.ms)} ${s.label}`).join(' · ');
}

/** Plain-text report for the shell's `traceroute`. */
export function traceText(traces: Trace[], navigatedAt: number, path: string): string[] {
  const { current, earlier } = splitByNavigation(traces, navigatedAt);
  const lines = [`traceroute to ${path}`];
  const assets = current.filter((t) => t.kind === 'asset');
  for (const t of current.filter((t) => t.kind !== 'asset')) {
    lines.push(`${t.kind.padEnd(9)}${t.path}  ${formatMs(t.total)}`, `  ${routeText(t)}`);
    const detail = t.kind === 'external' ? '' : detailText(t);
    if (detail) {
      lines.push(`  ${detail}`);
    }
  }
  if (assets.length > 0) {
    lines.push(`${'files'.padEnd(9)}${summarize(assets)}`);
  }
  if (earlier.length > 0) {
    lines.push(`+ ${earlier.length} loaded before this page`);
  }
  if (lines.length === 1) {
    lines.push('no requests since this page loaded');
  }
  return lines;
}

/** Every request this tab has timing for, traced. Reads the browser's globals. */
export function currentTraces(): Trace[] {
  const entries = [
    ...performance.getEntriesByType('navigation'),
    ...performance.getEntriesByType('resource'),
  ] as PerformanceResourceTiming[];
  return traceRequests(entries, {
    origin: location.origin,
    timeOrigin: performance.timeOrigin,
  });
}
