// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encodeMultipart } from './multipart.ts';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('encodeMultipart', () => {
  it('sends a text part with a content type as a field, not as a file', () => {
    const encoded = encodeMultipart(
      { kind: 'multipart', parts: [{ kind: 'text', key: 'tag', value: 'first' }, { kind: 'text', key: 'meta', value: '{"ok":true}', contentType: 'application/json' }] },
      [],
      'B',
    );
    expect(encoded).toEqual({
      ok: true,
      contentType: 'multipart/form-data; boundary=B',
      bytes: expect.any(Uint8Array),
    });
    if (!encoded.ok) throw new Error('expected a body');
    expect(text(encoded.bytes)).toBe(
      '--B\r\nContent-Disposition: form-data; name="tag"\r\n\r\nfirst\r\n'
      + '--B\r\nContent-Disposition: form-data; name="meta"\r\nContent-Type: application/json\r\n\r\n{"ok":true}\r\n'
      + '--B--\r\n',
    );
  });

  it('writes file bytes as they are, with the file name and the part, file or default type', () => {
    const bytes = new Uint8Array([0, 255, 10]);
    const encoded = encodeMultipart(
      { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'a.bin' }] },
      [{ partIndex: 0, fileName: 'a.bin', contentType: '', bytes }],
      'B',
    );
    if (!encoded.ok) throw new Error('expected a body');
    const head = new TextEncoder().encode('--B\r\nContent-Disposition: form-data; name="doc"; filename="a.bin"\r\nContent-Type: application/octet-stream\r\n\r\n');
    expect(encoded.bytes.slice(0, head.length)).toEqual(head);
    expect(encoded.bytes.slice(head.length, head.length + 3)).toEqual(bytes);
    expect(text(encoded.bytes.slice(head.length + 3))).toBe('\r\n--B--\r\n');
  });

  it('percent-encodes quotes and line breaks in names so they cannot end the header', () => {
    const encoded = encodeMultipart(
      { kind: 'multipart', parts: [{ kind: 'file', key: 'a"b\r\nc', fileRef: 'f' }] },
      [{ partIndex: 0, fileName: 'x".txt', contentType: 'text/plain', bytes: new Uint8Array() }],
      'B',
    );
    if (!encoded.ok) throw new Error('expected a body');
    expect(text(encoded.bytes)).toContain('name="a%22b%0D%0Ac"; filename="x%22.txt"');
  });

  it('names the file part that has no attachment', () => {
    expect(encodeMultipart({ kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'a.bin' }] }, [], 'B')).toEqual({ ok: false, missingPart: 'doc' });
  });
});
