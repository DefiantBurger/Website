// Play/pause, animation timing, and autoplay shared by the demos.

interface DemoPlayerOptions {
  frameMs: number;
  /** Advance the simulation one frame and draw it. */
  onFrame: () => void;
  /** Start the run over and draw it. Replay calls it. */
  restart: () => void;
  /** Whether the run is over, which stops playback. Omit for a demo that runs forever. */
  finished?: () => boolean;
}

/**
 * A demo's playback. Create it while the component initializes (it sets up effects),
 * and return `watch(root)` from `onMount`.
 */
export class DemoPlayer {
  playing = $state(false);
  #visible = $state(false);
  #options: DemoPlayerOptions;

  readonly finished = $derived.by(() => this.#options.finished?.() ?? false);
  readonly label = $derived(this.finished ? 'Replay' : this.playing ? 'Pause' : 'Play');

  constructor(options: DemoPlayerOptions) {
    this.#options = options;

    $effect(() => {
      if (this.finished) {
        this.playing = false;
      }
    });

    // Only animate while playing and on screen.
    $effect(() => {
      if (!this.playing || !this.#visible) {
        return;
      }
      return runFrames(options.frameMs, options.onFrame);
    });
  }

  toggle() {
    if (this.finished) {
      this.#options.restart();
      this.playing = true;
    } else {
      this.playing = !this.playing;
    }
  }

  /** Track whether `root` is on screen, and play once on first scroll into view. */
  watch(root: Element): () => void {
    return watchVisibility(
      root,
      (visible) => (this.#visible = visible),
      () => (this.playing = true),
    );
  }
}

/**
 * Call `onFrame` every `frameMs` until the returned function is called. Paced by
 * elapsed time, not display frames, so every refresh rate runs at the same speed.
 */
function runFrames(frameMs: number, onFrame: () => void): () => void {
  let previous: number | undefined;
  let owed = 0;
  let frame = requestAnimationFrame(function tick(now) {
    frame = requestAnimationFrame(tick);
    owed += previous === undefined ? frameMs : Math.min(now - previous, 100);
    previous = now;
    // 2 ms of slack so a 60 Hz display lands on every other frame despite timer jitter.
    if (owed < frameMs - 2) {
      return;
    }
    // Capped so a slow device or a stall doesn't queue a burst of catch-up frames.
    owed = Math.min(owed - frameMs, frameMs);
    onFrame();
  });
  return () => cancelAnimationFrame(frame);
}

/**
 * Report whether `root` is on screen, and call `onFirstView` the first time it is,
 * unless the reader prefers reduced motion. Returns a function that stops watching.
 */
function watchVisibility(
  root: Element,
  onChange: (visible: boolean) => void,
  onFirstView: () => void,
): () => void {
  let seen = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const observer = new IntersectionObserver((entries) => {
    // A fast scroll can batch several entries, oldest first; only the last is current.
    const visible = entries[entries.length - 1].isIntersecting;
    onChange(visible);
    if (visible && !seen) {
      seen = true;
      onFirstView();
    }
  });
  observer.observe(root);
  return () => observer.disconnect();
}
