import { isCredentialName, looksLikeCredentialLiteral } from '@bhramastra/api-contracts';
import { parseCsv } from '../suites/data.ts';
import type { PackFiles } from './writePack.ts';

export interface PackFinding {
  file: string;
  /** The name of the header, variable, column or field that holds the value. */
  key: string;
  /** Where in the file, such as `content.definition.headers[0].value`. */
  path: string;
  /** Never the value itself. */
  reason: string;
}

/** True when a value holds more than `{{references}}` and a scheme word such as `Bearer`. */
const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.replace(/\{\{[^{}]*\}\}/g, '').replace(/\b(?:bearer|basic|digest|token)\b/gi, '').trim() !== '';

function walk(file: string, node: unknown, path: string, out: PackFinding[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => walk(file, item, `${path}[${i}]`, out));
    return;
  }
  if (typeof node === 'string') {
    if (looksLikeCredentialLiteral(node)) out.push({ file, key: path.split('.').pop() ?? path, path, reason: 'The value looks like a pasted credential. Use a secret reference or a {{variable}}.' });
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  // A field row: { key: 'Authorization', value: 'Bearer ...' } names the credential in `key`.
  if (typeof obj.key === 'string' && typeof obj.value === 'string' && isCredentialName(obj.key) && filled(obj.value)) {
    out.push({ file, key: obj.key, path: `${path}.value`, reason: `"${obj.key}" is a credential name but holds a value. Use a secret reference.` });
  }
  for (const [name, child] of Object.entries(obj)) {
    if (name === 'value' && typeof child === 'string' && typeof obj.key === 'string' && isCredentialName(obj.key)) continue;
    walk(file, child, path ? `${path}.${name}` : name, out);
  }
}

/** Finds anything credential-like in a pack's files. Names the file and key; never prints the value. */
export function checkPack(files: PackFiles): PackFinding[] {
  const out: PackFinding[] = [];
  for (const path of Object.keys(files).sort()) {
    const text = files[path]!;
    if (path.endsWith('.csv')) {
      const table = parseCsv(text);
      const header = table[0] ?? [];
      header.forEach((column, c) => {
        if (isCredentialName(column.trim())) out.push({ file: path, key: column.trim(), path: `column ${c + 1}`, reason: 'A data column named like a credential. Keep secrets out of data files.' });
        else if (table.slice(1).some((row) => looksLikeCredentialLiteral(row[c] ?? ''))) out.push({ file: path, key: column.trim(), path: `column ${c + 1}`, reason: 'A cell looks like a pasted credential.' });
      });
      continue;
    }
    if (!path.endsWith('.json')) continue;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      out.push({ file: path, key: '', path: '', reason: 'This is not valid JSON.' });
      continue;
    }
    walk(path, json, '', out);
  }
  return out;
}
