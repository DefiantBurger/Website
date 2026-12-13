import qrcode from 'qrcode-generator';

export interface QrCode {
  /** Modules per side, not counting the quiet zone. */
  size: number;
  /** An SVG path covering the dark modules, one unit per module. */
  path: string;
}

/** A QR code for an ASCII string such as a serialized URL. */
export function makeQrCode(text: string): QrCode {
  // The library's byte mode keeps only each character's low byte, so anything else would be garbled.
  if (/[^\x20-\x7e]/.test(text)) {
    throw new Error('QR codes here encode printable ASCII only.');
  }
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const size = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row++) {
    // One rectangle per horizontal run of dark modules keeps the path short.
    let col = 0;
    while (col < size) {
      if (!qr.isDark(row, col)) {
        col++;
        continue;
      }
      const start = col;
      while (col < size && qr.isDark(row, col)) col++;
      path += `M${start} ${row}h${col - start}v1h${start - col}z`;
    }
  }
  return { size, path };
}
