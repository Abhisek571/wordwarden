/**
 * The site a page or frame belongs to. A frame with no address of its own (an editor in an about:blank frame) belongs to
 * the page that wrote it, which its origin names; a sandboxed one has neither and gives an empty name.
 */
export function pageHostname(location: Readonly<{ hostname: string }>, origin: string): string {
  if (location.hostname !== '' || origin === 'null') return location.hostname;
  return new URL(origin).hostname;
}

/** Whether a value is a plain host name or address, with no scheme, path or spaces. */
export function isSafeHostname(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 254) return false;
  // "example.org." is the same site as "example.org".
  if (value.endsWith('.')) return !value.endsWith('..') && isSafeHostname(value.slice(0, -1));
  if (/^\[[0-9a-f:.]+\]$/iu.test(value)) return value.includes(':');
  const labels = value.split('.');
  if (labels.every((label) => /^\d+$/u.test(label))) {
    return labels.length === 4 && labels.every((label) => Number(label) <= 255);
  }
  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      // Underscores are not allowed in domain names, but browsers open such hosts ("my_host.example").
      /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/iu.test(label),
  );
}
