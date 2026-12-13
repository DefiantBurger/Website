<script lang="ts">
  import { onMount } from 'svelte';

  import { apiJson } from '../api';
  import { commitInfo, formatUptime, type Uptime } from '../footer';
  import { requestTrace } from '../requestTrace/panel.svelte';
  import { REPO_URL, STATUS_PAGE_URL } from '../site';
  import ExternalLink from './ExternalLink.svelte';

  const commit = commitInfo(__BUILD_SHA__, REPO_URL);
  let uptime = $state<Uptime | null>(null);

  // Ambient info: on any failure the uptime segment just stays hidden.
  onMount(() => {
    apiJson<{ uptime: Uptime | null }>('/api/site-info/')
      .then((info) => (uptime = info.uptime))
      .catch(() => {});
  });
</script>

<footer class="footer">
  <ul class="footer-items">
    <li>
      <span class="label">build</span>
      {#if commit.url}
        <ExternalLink href={commit.url} aria-label="Commit {commit.short} on GitHub"
          >{commit.short}</ExternalLink
        >
      {:else}
        {commit.short}
      {/if}
      · {__BUILD_DATE__}
    </li>
    <li>
      <button
        id="request-trace-toggle"
        type="button"
        class="trace-toggle"
        aria-expanded={requestTrace.isOpen}
        aria-controls="request-trace"
        onclick={() => requestTrace.toggle()}>how this page got here</button
      >
    </li>
    <li class="uptime">
      <!-- Without a number, a plain link keeps the status page reachable. -->
      <!-- Better Stack's headline figure covers its 90-day history, so the numbers differ. -->
      <ExternalLink
        href={STATUS_PAGE_URL}
        title={uptime
          ? `Uptime over the last ${uptime.days} days. The status page averages up to 90 days.`
          : undefined}
      >
        {#if uptime}
          <span class="label">uptime</span>
          {formatUptime(uptime.percent)}% ({uptime.days}d)
        {:else}
          status
        {/if}
      </ExternalLink>
    </li>
  </ul>
</footer>

<style>
  .footer {
    border-top: var(--divider);
    padding: 1rem 2rem;
    font-size: 0.8rem;
  }

  .footer-items {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem 2rem;
  }

  /* Wide enough for "uptime 100.00% (30d)", so the row wraps the same before and
     after the uptime loads instead of the footer growing a line (layout shift). */
  .uptime {
    min-width: 20ch;
    text-align: center;
  }

  .label {
    color: var(--color-text-muted);
  }

  /* Styled as the footer's other links, since it sits among them. */
  .trace-toggle {
    padding: 0;
    border: 0;
    border-bottom: 1px dashed var(--color-text-primary);
    border-radius: 0;
    background: none;
    font-size: inherit;
  }

  .trace-toggle:hover {
    background: none;
    box-shadow: none;
    border-bottom-style: solid;
  }

  .trace-toggle[aria-expanded='true'] {
    border-bottom-style: solid;
  }

  @media (max-width: 768px) {
    .footer {
      padding: 1rem;
    }
  }
</style>
