<script lang="ts">
  import { requestTrace } from '../requestTrace/panel.svelte';
  import {
    bySite,
    currentTraces,
    detailText,
    formatMs,
    SOURCE_LABELS,
    splitByNavigation,
    summarize,
    type Trace,
  } from '../requestTrace/trace';
  import { router } from '../router.svelte';
  import { shell } from '../shell/shell.svelte';
  import { REPO_URL } from '../site';
  import ExternalLink from './ExternalLink.svelte';

  const docs = `${REPO_URL}/blob/main/documentation`;
  // Where each hop is documented. Anchors are checked by `just check-docs`.
  const HOP_DOCS = {
    cloudflare: `${docs}/ARCHITECTURE.md#system-topology`,
    vm: `${docs}/INFRASTRUCTURE.md#runtime-on-the-vm`,
    flask: `${docs}/IMPLEMENTATION.md#backend`,
  };

  // Bumped for each new request, so the card stays live.
  let version = $state(0);
  $effect(() => {
    const observer = new PerformanceObserver(() => version++);
    observer.observe({ type: 'resource' });
    return () => observer.disconnect();
  });

  const view = $derived.by(() => {
    void version;
    void router.path;
    const traces = currentTraces();
    const { current, earlier } = splitByNavigation(traces, router.navigatedAt);
    return {
      // The location comes from requests that reached the VM, whichever kind.
      cloudflare: traces.flatMap((t) => t.hops).find((h) => h.id === 'cloudflare')?.label,
      requests: current.filter((t) => t.kind === 'document' || t.kind === 'api'),
      files: current.filter((t) => t.kind === 'asset'),
      external: bySite(current.filter((t) => t.kind === 'external')),
      earlier: earlier.length,
    };
  });

  function close() {
    requestTrace.toggle();
    // Focus returns to the toggle for keyboard users, without jumping to the footer.
    document.getElementById('request-trace-toggle')?.focus({ preventScroll: true });
  }
</script>

{#snippet row(trace: Trace)}
  <li>
    <details>
      <summary>
        <span class="kind">{trace.kind === 'document' ? 'page' : trace.kind}</span>
        <span class="path">{trace.path}</span>
        <span class="ms">{formatMs(trace.total)}</span>
        <span class="source">{SOURCE_LABELS[trace.source]}</span>
      </summary>
      <p class="detail">{detailText(trace)}</p>
    </details>
  </li>
{/snippet}

<section
  id="request-trace"
  class="trace"
  class:above-shell={shell.isOpen}
  aria-labelledby="request-trace-title"
>
  <div class="header">
    <h2 id="request-trace-title">How this page got here</h2>
    {#if import.meta.env.DEV}
      <span class="demo" title="The dev server fakes Nginx's headers; timings are real">demo</span>
    {/if}
    <button type="button" class="close" aria-label="Close" onclick={close}>×</button>
  </div>
  <div class="body">
    <p class="chain">
      you → <ExternalLink href={HOP_DOCS.cloudflare}>{view.cloudflare ?? 'Cloudflare'}</ExternalLink
      >
      → <ExternalLink href={HOP_DOCS.vm}>tunnel → Nginx</ExternalLink>
      → <ExternalLink href={HOP_DOCS.flask}>Flask</ExternalLink>
    </p>
    <ul>
      {#each view.requests as trace, index (index)}
        {@render row(trace)}
      {/each}
      {#if view.files.length > 0}
        <li class="plain"><span class="kind">files</span> {summarize(view.files)}</li>
      {/if}
      {#if view.external.length > 0}
        <li>
          <details>
            <summary>
              <span class="kind">other</span>
              <span class="path">
                {view.external.reduce((n, site) => n + site.count, 0)} to other sites
              </span>
            </summary>
            <ul class="sites">
              {#each view.external as site (site.host)}
                <li class="plain">
                  <span class="path">{site.host}</span>
                  {#if site.count > 1}<span class="count">×{site.count}</span>{/if}
                  <span class="ms">{site.time}</span>
                </li>
              {/each}
            </ul>
          </details>
        </li>
      {/if}
    </ul>
    {#if view.requests.length + view.files.length + view.external.length === 0}
      <p class="muted">Nothing new on this page: it was all loaded already.</p>
    {/if}
    {#if view.earlier > 0}
      <p class="muted">+ {view.earlier} loaded before this page</p>
    {/if}
  </div>
</section>

<style>
  .trace {
    position: fixed;
    right: 1rem;
    bottom: 1rem;
    width: min(26rem, calc(100vw - 2rem));
    max-height: min(50vh, 24rem);
    z-index: 150; /* the shell's layer; the card sits above the shell when both are open */
    display: flex;
    flex-direction: column;
    background: var(--color-bg-surface);
    border: 2px solid var(--color-text-primary);
    border-radius: 3px;
    box-shadow: 0 6px 16px var(--color-primary-opacity-15);
    font-size: 0.8rem;
  }

  .trace.above-shell {
    bottom: calc(var(--shell-height) + 1rem);
  }

  .header {
    display: flex;
    align-items: center;
    gap: 1ch;
    padding: 0.3rem 0.4rem 0.3rem 0.75rem;
    border-bottom: var(--divider);
  }

  h2 {
    flex: 1;
    font-size: 0.85rem;
    margin: 0;
  }

  .close {
    padding: 0 0.5rem;
    font-size: 1rem;
    line-height: 1.4;
  }

  .body {
    overflow-y: auto;
    padding: 0.5rem 0.75rem 0.6rem;
  }

  p {
    margin: 0;
  }

  .chain {
    margin-bottom: 0.4rem;
  }

  ul {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  li {
    padding: 0.2rem 0;
    border-top: var(--divider);
  }

  summary,
  .plain {
    display: flex;
    gap: 1ch;
  }

  summary {
    cursor: pointer;
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  .kind {
    flex-shrink: 0;
    width: 8ch;
    color: var(--color-text-muted);
  }

  summary .kind::before {
    content: '▸ ';
    content: '▸ ' / '';
  }

  details[open] summary .kind::before {
    content: '▾ ';
    content: '▾ ' / '';
  }

  .path {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .ms,
  .count,
  .source {
    flex-shrink: 0;
  }

  .detail,
  .sites {
    padding: 0.15rem 0 0.1rem 9ch;
  }

  .sites li {
    border-top: none;
    padding: 0;
  }

  .source,
  .count,
  .detail,
  .demo,
  .muted {
    color: var(--color-text-muted);
  }

  .muted {
    margin-top: 0.3rem;
  }

  @media (max-width: 768px) {
    .trace {
      right: 0.5rem;
      bottom: 0.5rem;
      width: calc(100vw - 1rem);
    }

    .trace.above-shell {
      bottom: calc(var(--shell-height) + 0.5rem);
    }

    .detail,
    .sites {
      padding-left: 2ch;
    }
  }
</style>
