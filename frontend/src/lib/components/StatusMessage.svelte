<script lang="ts">
  import { onMount } from 'svelte';

  let {
    kind = 'loading',
    message = '',
    compact = false,
    quiet = false,
    fillScreen = false,
  }: {
    kind?: 'loading' | 'error' | 'success';
    message?: string;
    // Smaller box for sidebars and forms.
    compact?: boolean;
    // Colored text without the box, for forms with several messages close together.
    quiet?: boolean;
    // For a whole page that's still loading: holds the footer below the fold so it
    // doesn't jump (layout shift) when the page arrives.
    fillScreen?: boolean;
  } = $props();

  // Screen readers announce changes to a live region, not the content it is
  // inserted with, and callers mount this with the message already set. So
  // mount empty and fill in once the region is in the accessibility tree.
  let isReady = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (isReady = true), 100);
    return () => clearTimeout(timer);
  });
</script>

<div
  class="status-message prompt status-message--{kind}"
  class:compact
  class:quiet
  class:fill-screen={fillScreen}
  role={kind === 'error' ? 'alert' : 'status'}
  aria-live={kind === 'error' ? 'assertive' : 'polite'}
>
  {#if isReady}{message}{/if}
</div>

<style>
  .status-message {
    margin: 1rem 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .status-message--loading {
    color: var(--color-text-muted);
    --blink-opacity: 0.3;
    animation: blink 1s steps(1) infinite;
    font-size: 1.1rem;
  }

  .status-message--error,
  .status-message--success {
    border: 1px solid;
    padding: 1rem;
    border-radius: 3px;
  }

  .status-message--error {
    color: var(--color-error);
    background-color: var(--color-error-opacity-05);
  }

  .status-message--success {
    color: var(--color-success);
    background-color: var(--color-success-opacity-05);
  }

  .status-message.quiet {
    border: none;
    background: none;
    padding: 0;
  }

  .fill-screen {
    min-height: 100vh;
  }

  .compact {
    margin: 0;
    padding: 0.45rem 0.55rem;
    font-size: 0.82rem;
    line-height: 1.4;
  }
</style>
