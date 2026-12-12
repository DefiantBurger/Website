import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { Resvg } from '@resvg/resvg-js';

import { encodeRgbPng } from '../../plugins/png.ts';

/** Decodes a PNG by drawing it 1:1 with resvg, so the test needs no decoder of its own. */
function decode(png: Buffer, width: number, height: number): Uint8Array {
  const href = `data:image/png;base64,${png.toString('base64')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="${href}"/></svg>`;
  return new Resvg(svg).render().pixels;
}

describe('encodeRgbPng', () => {
  test('round-trips opaque pixels', () => {
    // Gradients and repeats, so every row filter gets used.
    const width = 37;
    const height = 23;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        rgba.set([(x * 7) & 0xff, (y * 11) & 0xff, (x * y) & 0xff, 255], i);
      }
    }
    const decoded = decode(encodeRgbPng(rgba, width, height), width, height);
    assert.deepEqual(Buffer.from(decoded), Buffer.from(rgba));
  });

  test('rejects a buffer of the wrong size', () => {
    assert.throws(() => encodeRgbPng(new Uint8Array(10), 2, 2), /expected 16 bytes/);
  });
});
