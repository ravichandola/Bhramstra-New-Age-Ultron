import { randomBytes } from 'node:crypto';
import { BRIDGE_LIMITS } from '@bhramastra/api-contracts';
import type { TransportAttachment, TransportRequest, TransportResult } from '@bhramastra/api-core';

export interface BuiltBody {
  bytes?: Uint8Array;
  /** The media type to send when the request did not set one. */
  contentType?: string;
  /** Replace any `Content-Type` the request set (multipart, which carries a generated boundary). */
  forceContentType?: boolean;
}

const quote = (value: string): string => value.replace(/[\r\n"]/g, (c) => (c === '"' ? '%22' : c === '\r' ? '%0D' : '%0A'));

/** Turns a compiled body into bytes. Returns a refusal the runner reports as a configuration error. */
export function buildBody(
  body: TransportRequest['body'],
  attachments: readonly TransportAttachment[] = [],
): { ok: true; built: BuiltBody } | { ok: false; error: Extract<TransportResult, { outcome: 'config_error' }> } {
  if (!body) return { ok: true, built: {} };
  const refuse = (code: string, name?: string) => ({
    ok: false as const,
    error: { outcome: 'config_error' as const, code, ...(name === undefined ? {} : { name }) },
  });
  if (body.kind === 'raw') return { ok: true, built: { bytes: Buffer.from(body.text, 'utf8'), contentType: body.mime } };
  if (body.kind === 'urlencoded') {
    return { ok: true, built: { bytes: Buffer.from(body.text, 'utf8'), contentType: 'application/x-www-form-urlencoded;charset=UTF-8' } };
  }
  const byIndex = new Map<number, TransportAttachment>();
  let total = 0;
  for (const attachment of attachments) {
    total += attachment.bytes.byteLength;
    byIndex.set(attachment.partIndex, attachment);
  }
  if (total > BRIDGE_LIMITS.attachmentBytes) return refuse('body_too_large');
  if (body.kind === 'binary') {
    const file = byIndex.get(0);
    if (!file) return refuse('missing_file', body.fileRef);
    return { ok: true, built: { bytes: file.bytes, contentType: body.contentType || file.contentType || 'application/octet-stream' } };
  }
  const boundary = `----bhramastra${randomBytes(12).toString('hex')}`;
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < body.parts.length; i++) {
    const part = body.parts[i]!;
    if (part.kind === 'text') {
      const type = part.contentType ? `Content-Type: ${part.contentType}\r\n` : '';
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.key)}"\r\n${type}\r\n${part.value}\r\n`));
      continue;
    }
    const file = byIndex.get(i);
    if (!file) return refuse('missing_file', part.key);
    const type = part.contentType || file.contentType || 'application/octet-stream';
    chunks.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.key)}"; filename="${quote(file.fileName)}"\r\nContent-Type: ${type}\r\n\r\n`),
      file.bytes,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { ok: true, built: { bytes: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}`, forceContentType: true } };
}
