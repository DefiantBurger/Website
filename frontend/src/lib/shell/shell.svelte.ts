// Shell state shared by the panel, the nav button, and the hotkey. Lines and
// history survive closing the panel, so they live here, not in the component.
import { loadRequestContextSnapshot } from '../aboutYou/api';
import { readBrowser } from '../aboutYou/browser';
import { getInteractionSnapshot } from '../aboutYou/interactionStore';
import { loadProject, projects } from '../projects/content';
import { navigate, router } from '../router.svelte';
import { theme } from '../theme.svelte';
import { complete, runCommand, type ShellHost } from './commands';
import { shatter } from './shatter';
import { buildFilesystem } from './filesystem';
import { ShellHistory } from './history';

export type ShellLine = { text: string; kind: 'input' | 'output' | 'error' };

/** A write-up's title and summary, then each block of its body as its own line. */
async function pageLines(slug: string): Promise<string[]> {
  const project = await loadProject(slug);
  return [project.title, project.summary, ...project.lines];
}

class ShellState {
  isOpen = $state(false);
  lines = $state<ShellLine[]>([{ text: 'Type help for commands.', kind: 'output' }]);
  // Not reactive: nothing renders it, and recall reads it only on keypress.
  readonly history = new ShellHistory();
  #fs = buildFilesystem(projects);
  // Focus goes back here on close.
  #opener: Element | null = null;

  #host(): ShellHost {
    return {
      fs: this.#fs,
      cwd: router.path,
      theme: theme.current,
      history: this.history.entries,
      navigate,
      setTheme: (value) => theme.set(value),
      openUrl: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
      clear: () => this.clear(),
      close: () => this.close(),
      pageLines,
      visitor: async () => ({
        context: await loadRequestContextSnapshot().catch(() => null),
        browser: readBrowser(),
        visit: getInteractionSnapshot(),
      }),
      // Loaded on use, like the footer's panel that shares it.
      traceroute: async () => {
        const { currentTraces, traceText } = await import('../requestTrace/trace');
        return traceText(currentTraces(), router.navigatedAt, router.path);
      },
      shatter: () =>
        void shatter(() => {
          this.clear();
          this.close();
        }),
    };
  }

  clear(): void {
    this.lines = [];
  }

  open(): void {
    this.#opener = document.activeElement;
    this.isOpen = true;
  }

  close(): void {
    this.isOpen = false;
    if (this.#opener instanceof HTMLElement && this.#opener.isConnected) {
      this.#opener.focus();
    }
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  /** Echoes `input`, runs it, and appends its output or error. */
  async submit(input: string): Promise<void> {
    this.lines.push({ text: input, kind: 'input' });
    const command = input.trim();
    this.history.add(command);
    if (!command) {
      return;
    }
    try {
      for (const text of await runCommand(command, this.#host())) {
        this.lines.push({ text, kind: 'output' });
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.lines.push({ text, kind: 'error' });
    }
  }

  /** The completed input; several candidates are also printed, like a real shell. */
  complete(input: string): string {
    const result = complete(input, this.#host());
    if (result.candidates.length > 0) {
      this.lines.push({ text: result.candidates.join('  '), kind: 'output' });
    }
    return result.input;
  }
}

export const shell = new ShellState();
