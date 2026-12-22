import type { TransportRequest } from './auth.ts';
import type { TransportAttachment } from './runner.ts';

type MultipartBody = Extract<NonNullable<TransportRequest['body']>, { kind: 'multipart' }>;

/** A quote, CR or LF in a field or file name would end the header early; they are percent-encoded as browsers do. */
const quote = (value: string): string => value.replace(/[\r\n"]/g, (c) => (c === '"' ? '%22' : c === '\r' ? '%0D' : '%0A'));

/**
 * One multipart/form-data body, the same bytes in every runner. A text part with a content type stays a field (no
 * file name), which servers read as a form value; `FormData` would send it as a file called "blob" instead.
 */
export function encodeMultipart(
  body: MultipartBody,
  attachments: readonly TransportAttachment[],
  boundary: string,
): { ok: true; bytes: Uint8Array; contentType: string } | { ok: false; missingPart: string } {
  const encoder = new TextEncoder();
  const byIndex = new Map(attachments.map((attachment) => [attachment.partIndex, attachment]));
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < body.parts.length; i++) {
    const part = body.parts[i]!;
    if (part.kind === 'text') {
      const type = part.contentType ? `Content-Type: ${part.contentType}\r\n` : '';
      chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.key)}"\r\n${type}\r\n${part.value}\r\n`));
      continue;
    }
    const file = byIndex.get(i);
    if (!file) return { ok: false, missingPart: part.key };
    const type = part.contentType || file.contentType || 'application/octet-stream';
    chunks.push(
      encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.key)}"; filename="${quote(file.fileName)}"\r\nContent-Type: ${type}\r\n\r\n`),
      file.bytes,
      encoder.encode('\r\n'),
    );
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes, contentType: `multipart/form-data; boundary=${boundary}` };
}
