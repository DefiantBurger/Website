<script lang="ts">
  import CopyButton from './CopyButton.svelte';
  import type { QrCode } from '../qr';

  let { link }: { link: string } = $props();

  // Hidden until asked for, since the code carries the access key.
  let shown = $state(false);
  let qr = $state<QrCode | null>(null);
  let error = $state<string | null>(null);

  async function toggle(): Promise<void> {
    shown = !shown;
    if (!shown || qr) return;
    try {
      // Loaded on demand so the encoder stays out of the page's bundle.
      const { makeQrCode } = await import('../qr');
      qr = makeQrCode(link);
      error = null;
    } catch {
      error = "Couldn't make a QR code.";
    }
  }
</script>

<div class="share-link">
  <div class="actions">
    <button type="button" class="qr-toggle" aria-expanded={shown} onclick={toggle}>
      {shown ? 'Hide QR code' : 'Show QR code'}
    </button>
    <CopyButton text={link} label="Copy download link" />
  </div>
  {#if shown}
    {#if qr}
      <figure>
        <!-- A 4-module quiet zone on every side, as scanners expect. -->
        <svg
          viewBox="-4 -4 {qr.size + 8} {qr.size + 8}"
          role="img"
          aria-label="QR code for the download link"
          shape-rendering="crispEdges"
        >
          <rect x="-4" y="-4" width={qr.size + 8} height={qr.size + 8} class="light" />
          <path d={qr.path} class="dark" />
        </svg>
        <figcaption>Scan to open these files on another device.</figcaption>
      </figure>
    {:else if error}
      <p class="error" role="alert">{error}</p>
    {/if}
  {/if}
</div>

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  .qr-toggle {
    padding: 0.35rem 0.75rem;
    font-size: 0.9rem;
    white-space: nowrap;
  }

  figure {
    margin: 1rem 0 0;
    text-align: center;
  }

  svg {
    display: block;
    width: min(16rem, 100%);
    margin: 0 auto;
  }

  .light {
    fill: var(--color-qr-light);
  }

  .dark {
    fill: var(--color-qr-dark);
  }

  figcaption {
    margin-top: 0.5rem;
    color: var(--color-text-muted);
    font-size: 0.9rem;
  }

  .error {
    margin: 0.5rem 0 0;
    color: var(--color-error);
    text-align: right;
  }
</style>
