import { parseDocument } from 'yaml';
import { ApiImportError } from './types';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * File text to a plain object. JSON and YAML errors are reported with their position, and never with a piece of
 * the file, which may hold a credential.
 */
export function parseDocumentText(text: string): unknown {
  if (text.length > MAX_FILE_BYTES) throw new ApiImportError('The file is larger than 5 MB. Split it and import the parts.');
  const source = text.replace(/^﻿/, '');
  if (!source.trim()) throw new ApiImportError('The file is empty.');
  return /^\s*[{[]/.test(source) ? parseJson(source) : parseYaml(source);
}

function parseJson(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    const first = parseDocument(source, { strict: true }).errors[0];
    if (first?.linePos) throw new ApiImportError('This is not valid JSON.', first.linePos[0].line, first.linePos[0].col);
    // YAML accepts a trailing comma that JSON does not, so look for it.
    const comma = source.search(/,\s*[}\]]/);
    if (comma >= 0) {
      const before = source.slice(0, comma).split('\n');
      throw new ApiImportError('This is not valid JSON: remove the trailing comma.', before.length, before.at(-1)!.length + 1);
    }
    throw new ApiImportError('This is not valid JSON.');
  }
}

function parseYaml(source: string): unknown {
  const doc = parseDocument(source);
  const first = doc.errors[0];
  if (first) {
    const at = first.linePos?.[0];
    const reason = first.code.toLowerCase().replace(/_/g, ' ');
    throw new ApiImportError(`This is not valid YAML: ${reason}.`, at?.line, at?.col);
  }
  try {
    // The alias limit stops "billion laughs" files.
    return doc.toJS({ maxAliasCount: 100 });
  } catch {
    throw new ApiImportError('This YAML file repeats aliases too many times to be read safely.');
  }
}
