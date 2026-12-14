import { isSecretName, placeholder } from '../secrets';
import type { SchemaNode } from '../types';

/**
 * A deterministic valid value for a schema. Values the file does not give and that cannot be made up safely
 * (ids, patterns) become `{{name}}` placeholders and are listed in `gaps`.
 */

const ID_NAME = /^(id|uuid)$|[a-z](Id|ID)$|[_-](id|uuid)$/;
const FORMATS: Record<string, string> = {
  email: 'user@example.com',
  date: '2026-01-01',
  'date-time': '2026-01-01T00:00:00Z',
  uri: 'https://example.com',
  url: 'https://example.com',
  hostname: 'example.com',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
};
const MAX_NODES = 3000;
export const MAX_GENERATED_LENGTH = 10_000;

export const step = (schema: SchemaNode): number =>
  schema.multipleOf ?? (schema.type === 'integer' ? 1 : (schema.maximum ?? Infinity) - (schema.minimum ?? -Infinity) < 2 ? ((schema.maximum! - schema.minimum!) / 10 || 1) : 1);

/** Float steps such as 0.1 + 0.2 must not print as 0.30000000000000004. */
export const tidy = (value: number): number => Number(value.toPrecision(12));

export const text = (length: number): string => 'a'.repeat(Math.max(0, Math.min(length, MAX_GENERATED_LENGTH)));

function numberIn(schema: SchemaNode): number {
  const low = schema.minimum === undefined ? undefined : schema.exclusiveMinimum ? schema.minimum + step(schema) : schema.minimum;
  const high = schema.maximum === undefined ? undefined : schema.exclusiveMaximum ? schema.maximum - step(schema) : schema.maximum;
  if (low !== undefined) return tidy(low);
  return tidy(high !== undefined && high < 1 ? high : 1);
}

const NAMED: [RegExp, string][] = [
  [/first_?name/i, 'Asha'],
  [/last_?name|surname/i, 'Rao'],
  [/user_?name|login/i, 'user{{$run}}'],
  [/phone|mobile/i, '9876543210'],
  [/name$/i, 'Test name'],
  [/city/i, 'Pune'],
  [/country/i, 'IN'],
  [/currency/i, 'INR'],
  [/zip|postal|pincode/i, '411001'],
  [/url|website|link/i, 'https://example.com'],
  [/date/i, '2026-01-01'],
  [/description|comment|note|message/i, 'Created by an automated test'],
];
const byName = (name: string): string => NAMED.find(([pattern]) => pattern.test(name))?.[1] ?? 'text';

export function sample(schema: SchemaNode | undefined, name: string, gaps: string[], budget = { left: MAX_NODES }, depth = 0): unknown {
  const gap = (why: string) => {
    gaps.push(`${name}: ${why}`);
    return placeholder(name);
  };
  if (!schema) return gap('the file does not describe this value.');
  if (isSecretName(name) && schema.type !== 'object' && schema.type !== 'array') return placeholder(name);
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  if (schema.unresolved) return gap('its schema is in another file.');
  if (--budget.left < 0 || depth > 16 || schema.unsupported === 'recursive') return gap('the structure is too deep to build.');
  if (schema.unsupported) return gap(`a "${schema.unsupported}" schema needs a value chosen by hand.`);

  if (schema.type === 'object') {
    const required = new Set(schema.required ?? []);
    // Every writable field is sent: a body with only the required ones is often empty. An optional field whose
    // value cannot be made up is left out instead of being asked for.
    return Object.fromEntries(
      Object.entries(schema.properties ?? {})
        .filter(([key, child]) => !child.readOnly && key !== '__proto__')
        .flatMap(([key, child]) => {
          const found: string[] = [];
          const value = sample(child, key, found, budget, depth + 1);
          if (required.has(key)) gaps.push(...found);
          else if (found.length || (isSecretName(key) && child.example === undefined)) return [];
          return [[key, value]];
        }),
    );
  }
  if (schema.type === 'array') {
    const count = Math.min(Math.max(schema.minItems ?? 1, 0), Math.min(schema.maxItems ?? 1, 20));
    return Array.from({ length: Math.max(count, Math.min(schema.minItems ?? 0, 20)) }, () => sample(schema.items, name, gaps, budget, depth + 1));
  }
  if (ID_NAME.test(name) || schema.format === 'uuid') return gap('an existing id is needed.');
  if (schema.type === 'boolean') return true;
  if (schema.type === 'integer' || schema.type === 'number') return numberIn(schema);
  if (schema.type !== 'string') return gap('the file does not say what type it is.');
  if (schema.pattern) return gap(`must match the pattern ${schema.pattern}.`);
  // {{$run}} is different in every run, so that creating the same thing twice is not refused.
  if (schema.format === 'email' || /e-?mail/i.test(name)) return 'user{{$run}}@example.com';
  if (schema.format && FORMATS[schema.format]) return FORMATS[schema.format];
  const value = byName(name);
  if (schema.minLength !== undefined && value.length < schema.minLength) return text(schema.minLength);
  return schema.maxLength !== undefined && value.length > schema.maxLength ? text(schema.maxLength) : value;
}
