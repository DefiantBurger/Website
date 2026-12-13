import assert from 'node:assert/strict';
import { describe, test } from 'vitest';

import { demoTiming } from '../../plugins/devServerTiming.ts';
import { coloLabel } from '../../src/lib/requestTrace/colos.ts';
import {
  bySite,
  detailText,
  formatAge,
  routeText,
  splitByNavigation,
  summarize,
  traceRequests,
  traceText,
  type TimingEntry,
  type TraceContext,
} from '../../src/lib/requestTrace/trace.ts';

const ORIGIN = 'https://example.com';
// Visitor's wall clock at performance.now() = 0.
const TIME_ORIGIN = 1_800_000_000_000;
const ctx: TraceContext = { origin: ORIGIN, timeOrigin: TIME_ORIGIN };

type Metrics = { app?: number; nginx?: number; served?: number; edge?: string };

/** A request that started at `start` (ms since time origin), with its Server-Timing metrics. */
function entry(
  path: string,
  start: number,
  metrics: Metrics = {},
  extra: Partial<TimingEntry> = {},
): TimingEntry {
  const serverTiming = [];
  if (metrics.app !== undefined) {
    serverTiming.push({ name: 'app', duration: metrics.app, description: '' });
  }
  if (metrics.nginx !== undefined) {
    serverTiming.push({ name: 'nginx', duration: metrics.nginx, description: '' });
  }
  if (metrics.served !== undefined) {
    serverTiming.push({
      name: 'served',
      duration: 0,
      description: (metrics.served / 1000).toFixed(3),
    });
  }
  if (metrics.edge) {
    serverTiming.push({
      name: 'edge',
      duration: 0,
      description: `a6988c6f7d73eabc-${metrics.edge}`,
    });
  }
  return {
    name: path.startsWith('http') ? path : `${ORIGIN}${path}`,
    entryType: 'resource',
    startTime: start,
    requestStart: start + 5,
    responseStart: start + 105,
    responseEnd: start + 125,
    transferSize: 1000,
    decodedBodySize: 900,
    serverTiming,
    ...extra,
  };
}

/** Served by Nginx just now (when the response started, by the visitor's clock). */
const fresh = (start: number, metrics: Metrics = {}): Metrics => ({
  served: TIME_ORIGIN + start + 105,
  ...metrics,
});

const doc = entry('/about', 0, fresh(0, { nginx: 1, edge: 'ORD' }), { entryType: 'navigation' });

describe('traceRequests', () => {
  test('an API call that reached Flask splits its time across the hops', () => {
    const [, api] = traceRequests(
      [doc, entry('/api/site-info/', 500, fresh(500, { app: 32, nginx: 35, edge: 'ORD' }))],
      ctx,
    );
    assert.equal(api.kind, 'api');
    assert.equal(api.source, 'origin');
    assert.equal(routeText(api), 'you → Cloudflare ORD (Chicago) → tunnel → Nginx → Flask');
    assert.deepEqual(api.segments, [
      { label: 'Cloudflare + tunnel', ms: 65 },
      { label: 'Nginx', ms: 3 },
      { label: 'Flask', ms: 32 },
      { label: 'download', ms: 20 },
    ]);
  });

  test("an API response without Flask's metric stops at Nginx (e.g. a 429)", () => {
    const [, api] = traceRequests(
      [doc, entry('/api/x/', 500, fresh(500, { nginx: 0, edge: 'ORD' }))],
      ctx,
    );
    assert.deepEqual(
      api.hops.map((h) => h.id),
      ['cloudflare', 'tunnel', 'nginx'],
    );
  });

  test("an old served time means Cloudflare's cache, shown at the page's edge location", () => {
    const hourAgo = TIME_ORIGIN - 3_600_000;
    const [, asset] = traceRequests(
      [doc, entry('/assets/app.js', 50, { nginx: 0, served: hourAgo, edge: 'LHR' })],
      ctx,
    );
    assert.equal(asset.source, 'edge-cache');
    assert.equal(routeText(asset), 'you → Cloudflare ORD (Chicago)');
    assert.equal(detailText(asset), "Cloudflare's copy; the VM last sent it 1 h ago");
  });

  test("the document's served time corrects a visitor clock that's off", () => {
    const skew = 10 * 60_000; // The server's clock is 10 minutes ahead.
    const skewedDoc = entry(
      '/',
      0,
      { nginx: 1, served: TIME_ORIGIN + 105 + skew },
      { entryType: 'navigation' },
    );
    const asset = entry('/assets/app.js', 50, { nginx: 0, served: TIME_ORIGIN + 155 + skew });
    assert.equal(traceRequests([skewedDoc, asset], ctx)[1].source, 'origin');
  });

  test('nothing transferred but a body means the browser cache', () => {
    const [, asset] = traceRequests(
      [doc, entry('/assets/app.js', 50, {}, { transferSize: 0 })],
      ctx,
    );
    assert.equal(asset.source, 'browser-cache');
    assert.equal(routeText(asset), 'you (browser cache)');
  });

  test('other origins are external, with no breakdown', () => {
    const [, tile] = traceRequests(
      [doc, entry('https://tile.openstreetmap.org/1/0/0.png', 50)],
      ctx,
    );
    assert.equal(tile.kind, 'external');
    assert.equal(routeText(tile), 'you → tile.openstreetmap.org');
  });

  test('other sites group by host, busiest first, with a time range', () => {
    const tile = (n: number, ms: number) =>
      entry(`https://tile.openstreetmap.org/1/0/${n}.png`, 0, {}, { responseEnd: ms });
    const traces = traceRequests(
      [
        tile(0, 12),
        tile(1, 140),
        entry('https://fonts.example.org/a.woff2', 0, {}, { responseEnd: 40 }),
      ],
      ctx,
    );
    assert.deepEqual(bySite(traces), [
      { host: 'tile.openstreetmap.org', count: 2, time: '12–140 ms' },
      { host: 'fonts.example.org', count: 1, time: '40 ms' },
    ]);
  });

  test('without Nginx metrics there is nothing to trace', () => {
    const api = entry('/api/health/', 0, { app: 2 });
    const [prod] = traceRequests([api], ctx);
    assert.equal(prod.source, 'unknown');
    assert.equal(routeText(prod), 'you → ?');
  });
});

describe('splitByNavigation', () => {
  test('keeps earlier documents and assets but not earlier API calls', () => {
    const traces = traceRequests(
      [doc, entry('/assets/app.js', 50), entry('/api/a/', 60), entry('/api/b/', 2000)],
      ctx,
    );
    const { current, earlier } = splitByNavigation(traces, 1000);
    assert.deepEqual(
      current.map((t) => t.path),
      ['/api/b/'],
    );
    assert.deepEqual(
      earlier.map((t) => t.path),
      ['/about', '/assets/app.js'],
    );
  });
});

describe('formatting', () => {
  test('summarize counts by source, most first', () => {
    const traces = traceRequests(
      [doc, ...['a', 'b'].map((n) => entry(`/assets/${n}.js`, 50, {}, { transferSize: 0 }))],
      ctx,
    );
    assert.equal(summarize(traces), '3: 2 browser cache · 1 VM');
  });

  test('traceText lists the page, then groups files', () => {
    const traces = traceRequests([doc, entry('/assets/app.js', 50, {}, { transferSize: 0 })], ctx);
    assert.deepEqual(traceText(traces, 0, '/about'), [
      'traceroute to /about',
      'document /about  125 ms',
      '  you → Cloudflare ORD (Chicago) → tunnel → Nginx',
      '  99 ms Cloudflare + tunnel · 1.0 ms Nginx · 20 ms download',
      'files    1: 1 browser cache',
    ]);
  });

  test('formatAge picks a unit', () => {
    assert.deepEqual([45_000, 26 * 60_000, 3 * 3_600_000, 2 * 86_400_000].map(formatAge), [
      '45 s',
      '26 min',
      '3 h',
      '2 d',
    ]);
  });

  test('coloLabel names known locations and leaves others bare', () => {
    assert.equal(coloLabel('ORD'), 'ORD (Chicago)');
    assert.equal(coloLabel('XYZ'), 'XYZ');
  });
});

describe('dev server demo headers', () => {
  const now = TIME_ORIGIN + 1000;
  /** The demo header parsed back into the metrics a browser would report. */
  const metricsOf = (header: string) =>
    header.split(', ').map((m) => {
      const [name, ...params] = m.split(';');
      const value = (key: string) =>
        params.find((p) => p.startsWith(`${key}=`))?.slice(key.length + 1);
      return {
        name,
        duration: Number(value('dur') ?? 0),
        description: (value('desc') ?? '').replaceAll('"', ''),
      };
    });

  test("trace as the VM's own response, with Nginx's time just above Flask's", () => {
    const serverTiming = [
      { name: 'app', duration: 31.6, description: '' },
      ...metricsOf(demoTiming('/api/x/', 'app;dur=31.6', now)),
    ];
    const [doc] = traceRequests(
      [entry('/', 0, {}, { entryType: 'navigation', responseStart: 1000, serverTiming })],
      ctx,
    );
    assert.equal(doc.source, 'origin');
    assert.equal(routeText(doc), 'you → Cloudflare ORD (Chicago) → tunnel → Nginx → Flask');
    assert.equal(doc.segments.find((s) => s.label === 'Nginx')?.ms.toFixed(1), '0.4');
  });

  test("prebundled dependencies play Cloudflare's cached files", () => {
    const docTiming = metricsOf(demoTiming('/', '', now));
    const depTiming = metricsOf(demoTiming('/node_modules/.vite/deps/svelte.js', '', now));
    const traces = traceRequests(
      [
        entry(
          '/',
          0,
          {},
          { entryType: 'navigation', responseStart: 1000, serverTiming: docTiming },
        ),
        entry(
          '/node_modules/.vite/deps/svelte.js',
          0,
          {},
          { responseStart: 1000, serverTiming: depTiming },
        ),
      ],
      ctx,
    );
    assert.deepEqual(
      traces.map((t) => t.source),
      ['origin', 'edge-cache'],
    );
  });
});
