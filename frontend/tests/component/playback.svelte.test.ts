import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoPlayer } from '../../src/lib/demos/playback.svelte';

// Browser APIs the player uses, faked so the test controls time and visibility.
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let observed: (visible: boolean) => void;
let reducedMotion: boolean;

beforeEach(() => {
  frames = new Map();
  nextFrame = 1;
  reducedMotion = false;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(nextFrame, callback);
    return nextFrame++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        observed = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

/** Run every pending animation frame at `now` ms. */
function tick(now: number) {
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) {
    callback(now);
  }
}

function setup(options: { finished?: () => boolean } = {}) {
  const onFrame = vi.fn();
  const restart = vi.fn();
  let player!: DemoPlayer;
  const destroy = $effect.root(() => {
    player = new DemoPlayer({ frameMs: 30, onFrame, restart, ...options });
  });
  flushSync();
  const stopWatching = player.watch({} as Element);
  return {
    player,
    onFrame,
    restart,
    cleanup: () => {
      stopWatching();
      destroy();
    },
  };
}

function show(visible: boolean) {
  observed(visible);
  flushSync();
}

describe('DemoPlayer', () => {
  it('autoplays on first view only, and animates only while on screen', () => {
    const { player, onFrame, cleanup } = setup();
    expect(player.playing).toBe(false);
    show(true);
    expect(player.playing).toBe(true);
    tick(0);
    expect(onFrame).toHaveBeenCalledTimes(1);

    show(false);
    expect(frames.size).toBe(0);
    player.playing = false;
    flushSync();
    show(true);
    expect(player.playing).toBe(false);
    cleanup();
  });

  it("doesn't autoplay under reduced motion", () => {
    reducedMotion = true;
    const { player, cleanup } = setup();
    show(true);
    expect(player.playing).toBe(false);
    cleanup();
  });

  it('paces frames by elapsed time, not display refreshes', () => {
    const { player, onFrame, cleanup } = setup();
    player.playing = true;
    show(true);
    // At 60 Hz, a 30 ms frame lands on every other refresh.
    for (let i = 0; i < 6; i++) {
      tick(i * 16.7);
    }
    expect(onFrame).toHaveBeenCalledTimes(3);
    cleanup();
  });

  it('stops when finished and replays from the start', () => {
    let finished = $state(false);
    const { player, restart, cleanup } = setup({ finished: () => finished });
    player.toggle();
    flushSync();
    expect(player.label).toBe('Pause');

    finished = true;
    flushSync();
    expect(player.playing).toBe(false);
    expect(player.label).toBe('Replay');

    player.toggle();
    expect(restart).toHaveBeenCalledOnce();
    expect(player.playing).toBe(true);
    cleanup();
  });

  it('toggles play and pause when the run never finishes', () => {
    const { player, restart, cleanup } = setup();
    expect(player.label).toBe('Play');
    player.toggle();
    expect(player.label).toBe('Pause');
    player.toggle();
    expect(player.label).toBe('Play');
    expect(restart).not.toHaveBeenCalled();
    cleanup();
  });
});
