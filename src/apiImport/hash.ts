/** A short, stable, non-cryptographic fingerprint (two FNV-1a passes), used for ids and change detection. */
export function fingerprint(text: string): string {
  return [0x811c9dc5, 0x01000193 ^ 0x5bd1e995]
    .map((seed) => {
      let hash = seed >>> 0;
      for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
      return hash.toString(16).padStart(8, '0');
    })
    .join('');
}
