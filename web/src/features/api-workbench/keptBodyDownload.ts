/** A response body kept completely in memory (bytes, not the text preview). `bytes` is null when it is not kept. */
export interface KeptBody {
  bytes: Uint8Array | null;
  complete: boolean;
  /** How much of the body the viewer shows. */
  shownBytes: number;
  /** The body went over the runner's cap. */
  tooLarge: boolean;
}

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf',
  'application/zip': 'zip', 'application/json': 'json', 'text/plain': 'txt', 'text/csv': 'csv', 'application/xml': 'xml',
};
const RISKY_EXTENSION = /\.(exe|bat|cmd|com|scr|msi|ps1|sh|js|vbs|jar|app|dmg|html?|svg)$/i;

function headerValue(headers: readonly (readonly [string, string])[], name: string): string | undefined {
  return headers.find(([key]) => key.toLowerCase() === name)?.[1];
}

/** A file name that cannot leave the downloads folder or run by itself. */
export function safeDownloadName(headers: readonly (readonly [string, string])[]): string {
  const disposition = headerValue(headers, 'content-disposition') ?? '';
  const star = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(disposition);
  let raw = star ?? plain?.[2] ?? plain?.[1] ?? '';
  try { raw = star ? decodeURIComponent(raw) : raw; } catch { /* keep the raw text */ }
  const last = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = last.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim().replace(/^\.+/, '').slice(0, 120);
  if (cleaned) return RISKY_EXTENSION.test(cleaned)
    ? `${cleaned}.download` : cleaned;
  const type = headerValue(headers, 'content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  return `response.${EXTENSION_BY_TYPE[type] ?? 'bin'}`;
}

export function keptBodyNotice(kept: KeptBody): string | null {
  if (!kept.tooLarge) return null;
  return `Too large to keep. Showing the first ${Math.max(1, Math.round(kept.shownBytes / 1024))} KB.`;
}

/** Downloads the exact bytes as an inert octet-stream, so the browser never renders it. */
export function downloadKeptBody(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
