// Download links carry the access key in the URL fragment (`#key=...`), which browsers never
// send to the server.

const KEY_PARAM = 'key';

/** The access key in a location hash, or null when there isn't one. */
export function keyFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get(KEY_PARAM)?.trim() || null;
}

/** A link to `pageUrl` that opens with `key`'s files listed. */
export function downloadLink(pageUrl: string, key: string): string {
  const url = new URL(pageUrl);
  url.hash = new URLSearchParams({ [KEY_PARAM]: key.trim() }).toString();
  return url.toString();
}
