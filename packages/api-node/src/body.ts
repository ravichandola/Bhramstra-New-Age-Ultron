import { randomBytes } from 'node:crypto';
import { BRIDGE_LIMITS } from '@bhramastra/api-contracts';
import { encodeMultipart, type TransportAttachment, type TransportRequest, type TransportResult } from '@bhramastra/api-core';

export interface BuiltBody {
  bytes?: Uint8Array;
  /** The media type to send when the request did not set one. */
  contentType?: string;
  /** Replace any `Content-Type` the request set (multipart, which carries a generated boundary). */
  forceContentType?: boolean;
}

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
  const encoded = encodeMultipart(body, attachments, `----bhramastra${randomBytes(12).toString('hex')}`);
  if (!encoded.ok) return refuse('missing_file', encoded.missingPart);
  return { ok: true, built: { bytes: encoded.bytes, contentType: encoded.contentType, forceContentType: true } };
}
