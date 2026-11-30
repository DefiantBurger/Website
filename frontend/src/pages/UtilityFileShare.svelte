<script lang="ts" module>
  import type { PageLayout } from '../lib/router.svelte';

  export const layout: PageLayout = { wide: true };
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import FormMessages from '../lib/components/FormMessages.svelte';
  import PageHeader from '../lib/components/PageHeader.svelte';
  import Panel from '../lib/components/Panel.svelte';
  import StatusMessage from '../lib/components/StatusMessage.svelte';
  import FilePicker from '../lib/fileshare/components/FilePicker.svelte';
  import FileRows from '../lib/fileshare/components/FileRows.svelte';
  import KeyField from '../lib/fileshare/components/KeyField.svelte';
  import UploadProgressBar from '../lib/fileshare/components/UploadProgressBar.svelte';
  import { FileShareController } from '../lib/fileshare/controller.svelte';
  import CopyButton from '../lib/fileshare/components/CopyButton.svelte';
  import { routeDefinitions } from '../lib/routeDefinitions';
  import { SITE_ORIGIN } from '../lib/site';

  const fs = new FileShareController();
  // Always the live site's script, which talks to the live API.
  const terminalCommand = `curl -fsSL ${SITE_ORIGIN}/fileshare.sh | sh`;

  onMount(() => {
    void fs.loadStatus();
    void fs.listFromLink();
    // A link pasted into a tab already on this page changes only the hash, without a reload.
    const onHashChange = () => void fs.listFromLink();
    // Anywhere on the page, so Ctrl+V works without focusing the picker; text pastes pass through.
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length > 0) {
        event.preventDefault();
        fs.pasteFiles(files);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('paste', onPaste);
    };
  });
</script>

<PageHeader
  title="Utilities / {routeDefinitions.fileShare.meta.title}"
  description="Send files to anyone who has the access key. Your browser encrypts each file and its name before upload, so the server only stores ciphertext. Files expire after a few minutes, and uploading again with the same key replaces its earlier files."
/>

{#if fs.statusTask.error}
  <StatusMessage kind="error" message={fs.statusTask.error} />
{/if}

<section class="auto-grid" style:--grid-min="22rem">
  <Panel
    element="form"
    title="Upload"
    onsubmit={(event) => {
      event.preventDefault();
      void fs.sendFiles();
    }}
  >
    <FilePicker id="upload-files" files={fs.files} onchange={(files) => fs.setFiles(files)} />
    <KeyField
      id="upload-key"
      placeholder="Your own key, or Generate one"
      bind:value={fs.sendKey}
      generated={fs.showGeneratedKey ? fs.generatedKey : null}
    >
      <button type="button" onclick={() => fs.generateKey()}>Generate</button>
    </KeyField>
    <button type="submit" class="upload" disabled={fs.send.busy}>
      {fs.send.busy ? 'Uploading...' : 'Upload'}
    </button>
    {#if fs.progress}
      <UploadProgressBar progress={fs.progress} files={fs.files} />
    {/if}
    <FormMessages error={fs.send.error} success={fs.send.success} quiet />
    {#if fs.uploadedLink}
      <div class="share-link">
        <CopyButton text={fs.uploadedLink} label="Copy download link" />
      </div>
    {/if}
  </Panel>

  <Panel
    element="form"
    title="Download"
    onsubmit={(event) => {
      event.preventDefault();
      void fs.list();
    }}
  >
    <KeyField id="download-key" placeholder="The key you were given" bind:value={fs.receiveKey}>
      <button type="submit" disabled={fs.receive.busy}>List files</button>
    </KeyField>
    <FileRows files={fs.listed} busy={fs.receive.busy} ondownload={(files) => fs.download(files)} />
    <FormMessages error={fs.receive.error} success={fs.receive.success} quiet />
    <div class="terminal">
      <p>From a terminal (asks for the key):</p>
      <div class="command">
        <code>{terminalCommand}</code>
        <CopyButton text={terminalCommand} />
      </div>
    </div>
  </Panel>
</section>

<p class="status-line">{fs.statusLine}</p>

<style>
  .upload {
    width: 100%;
  }

  .share-link {
    display: flex;
    justify-content: flex-end;
  }

  .terminal {
    color: var(--color-text-muted);
    font-size: 0.9rem;
  }

  .terminal p {
    margin: 0 0 0.25rem;
  }

  .command {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }

  .command code {
    overflow-wrap: anywhere;
  }

  .status-line {
    margin-top: 1rem;
    color: var(--color-text-muted);
    font-size: 0.9rem;
    text-align: center;
  }
</style>
