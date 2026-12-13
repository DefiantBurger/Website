import qrcode from 'qrcode-generator';
import { describe, expect, test } from 'vitest';

import { downloadLink } from '../../src/lib/fileshare/link';
import { makeQrCode } from '../../src/lib/fileshare/qr';

/** Fills a grid from the `M x y h w v1 h -w z` runs `makeQrCode` emits. */
function rasterize(size: number, path: string): boolean[][] {
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let col = Number(x); col < Number(x) + Number(w); col++) {
      grid[Number(y)][col] = true;
    }
  }
  return grid;
}

describe('makeQrCode', () => {
  test("draws exactly the library's dark modules", () => {
    const text = downloadLink(
      'https://josephcicalese.com/utilities/fileshare',
      'apple banana cherry',
    );
    const { size, path } = makeQrCode(text);

    const reference = qrcode(0, 'M');
    reference.addData(text);
    reference.make();
    expect(size).toBe(reference.getModuleCount());
    const expected = Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, col) => reference.isDark(row, col)),
    );
    expect(rasterize(size, path)).toEqual(expected);
  });

  test('fits the longest key the page accepts', () => {
    const key = 'é'.repeat(128); // Percent-encodes to 6 characters each, the worst case.
    const { size } = makeQrCode(
      downloadLink('https://josephcicalese.com/utilities/fileshare', key),
    );
    expect(size).toBeLessThanOrEqual(177); // Version 40.
  });

  test('refuses text the byte mode would garble', () => {
    expect(() => makeQrCode('https://example.com/#key=café')).toThrow();
  });
});
