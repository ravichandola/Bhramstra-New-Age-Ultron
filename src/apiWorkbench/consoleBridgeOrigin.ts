/** The one Console origin this build allows to ask about its Workbench connection. */
export function consoleBridgeOrigin(value: string | undefined, enabled: string | undefined): string | undefined {
  if (enabled !== '1' || !value?.trim()) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }

  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return undefined;
  if (url.username || url.password || url.hostname.includes('*') || url.hostname.endsWith('.')) return undefined;
  return url.origin;
}

/** Chrome treats a missing match-pattern port as any port, including for HTTPS. */
export function consoleBridgeMatch(origin: string): string {
  const url = new URL(origin);
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return `${url.protocol}//${url.hostname}:${port}/*`;
}
