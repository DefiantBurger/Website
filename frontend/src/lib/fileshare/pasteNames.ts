// Browsers name raw clipboard image data (a screenshot, "Copy image") image.png.
const CLIPBOARD_IMAGE_NAME = /^image\.([a-z0-9]+)$/i;

/** `name (n).ext`, the same convention the terminal downloader uses. */
function numbered(name: string, n: number): string {
  if (n === 1) {
    return name;
  }
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/**
 * Names for pasted files, distinct from each other and from `taken`: clipboard images become
 * `pasted-1.png`, `pasted-2.png`, ..., and a real name that's already taken gets a ` (2)`.
 */
export function pastedFileNames(names: readonly string[], taken: Iterable<string>): string[] {
  const used = new Set(taken);
  return names.map((name) => {
    const image = CLIPBOARD_IMAGE_NAME.exec(name);
    const candidate = image
      ? (n: number) => `pasted-${n}.${image[1]}`
      : (n: number) => numbered(name, n);
    let n = 1;
    while (used.has(candidate(n))) {
      n++;
    }
    const result = candidate(n);
    used.add(result);
    return result;
  });
}
