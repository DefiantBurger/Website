// Opaque RGBA pixels to a compact PNG. resvg's own encoder keeps the alpha channel and
// compresses lightly; dropping alpha, choosing each row's filter, and deflating at level 9
// makes the glow-heavy link-preview cards about 30% smaller with the same pixels.
import { crc32, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const BYTES_PER_PIXEL = 3;

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pl = Math.abs(p - left);
  const pu = Math.abs(p - up);
  const pul = Math.abs(p - upLeft);
  if (pl <= pu && pl <= pul) {
    return left;
  }
  return pu <= pul ? up : upLeft;
}

/** Row filter `type` applied to `row` (PNG spec, section 9). */
function filterRow(type: number, row: Buffer, prev: Buffer): Buffer {
  const out = Buffer.alloc(row.length);
  for (let x = 0; x < row.length; x++) {
    const left = x >= BYTES_PER_PIXEL ? row[x - BYTES_PER_PIXEL] : 0;
    const up = prev[x];
    const upLeft = x >= BYTES_PER_PIXEL ? prev[x - BYTES_PER_PIXEL] : 0;
    const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][type];
    out[x] = (row[x] - predictor) & 0xff;
  }
  return out;
}

// The usual heuristic: the filter whose output bytes, read as signed, sum smallest.
const cost = (filtered: Buffer) => filtered.reduce((sum, v) => sum + (v < 128 ? v : 256 - v), 0);

/** Encodes RGBA pixels as an 8-bit RGB PNG; alpha is dropped, so the image must be opaque. */
export function encodeRgbPng(rgba: Uint8Array, width: number, height: number): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new Error(`png: expected ${width * height * 4} bytes of RGBA, got ${rgba.length}`);
  }
  const stride = width * BYTES_PER_PIXEL;
  const raw = Buffer.alloc(height * (stride + 1));
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      row[x * 3] = rgba[from];
      row[x * 3 + 1] = rgba[from + 1];
      row[x * 3 + 2] = rgba[from + 2];
    }
    let best: { type: number; data: Buffer; cost: number } = { type: 0, data: row, cost: Infinity };
    for (let type = 0; type <= 4; type++) {
      const data = filterRow(type, row, prev);
      const c = cost(data);
      if (c < best.cost) {
        best = { type, data, cost: c };
      }
    }
    const at = y * (stride + 1);
    raw[at] = best.type;
    best.data.copy(raw, at + 1);
    prev = row;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // color type: truecolor (RGB)
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
