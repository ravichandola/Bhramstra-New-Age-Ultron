import { MAX_REGEX_INPUT, safeRegex } from './safeRegex.ts';

/**
 * A JSON Schema checker for the keywords testers use. It never loads a `$ref`. A keyword it does not know makes the
 * whole check "unsupported" (the caller reports not checked), so a schema is never silently half applied.
 */
const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', 'examples', 'default', 'example', 'format', 'deprecated', 'readOnly', 'writeOnly']);
const KNOWN = new Set([
  'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems',
  'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'allOf', 'anyOf', 'oneOf', 'not', 'nullable',
]);
const MAX_DEPTH = 32;
const MAX_ERRORS = 10;

export type SchemaOutcome = { kind: 'valid' } | { kind: 'invalid'; errors: string[] } | { kind: 'unsupported'; reason: string };

class Unsupported extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

const typeMatches = (value: unknown, type: string) => {
  const actual = typeOf(value);
  return type === actual || (type === 'number' && actual === 'integer');
};

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => equal(item, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  return false;
}

const MAX_STEPS = 50_000;
const codePoints = (text: string) => Array.from(text).length;

function check(value: unknown, schema: unknown, at: string, errors: string[], depth: number, budget: { steps: number } = { steps: 0 }): void {
  if (++budget.steps > MAX_STEPS) throw new Unsupported('The schema is too complex to check.');
  if (depth > MAX_DEPTH) throw new Unsupported('The schema is nested too deeply.');
  if (schema === true) return;
  if (schema === false) { errors.push(`${at}: no value is allowed here`); return; }
  if (!isObject(schema)) throw new Unsupported('A schema must be an object.');
  for (const key of Object.keys(schema)) {
    if (key === '$ref' || key === '$defs' || key === 'definitions') throw new Unsupported('$ref is not supported. Put the schema inline.');
    if (!KNOWN.has(key) && !ANNOTATIONS.has(key)) throw new Unsupported(`The keyword "${key}" is not supported.`);
  }
  const wantNumber = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'];
  for (const key of wantNumber) if (key in schema && (typeof schema[key] !== 'number' || !Number.isFinite(schema[key]))) throw new Unsupported(`"${key}" must be a number.`);
  if ('pattern' in schema && typeof schema.pattern !== 'string') throw new Unsupported('"pattern" must be text.');
  if ('required' in schema && !(Array.isArray(schema.required) && schema.required.every((k) => typeof k === 'string'))) throw new Unsupported('"required" must be a list of names.');
  if ('properties' in schema && !isObject(schema.properties)) throw new Unsupported('"properties" must be an object.');
  if ('enum' in schema && !Array.isArray(schema.enum)) throw new Unsupported('"enum" must be a list.');
  if ('nullable' in schema && typeof schema.nullable !== 'boolean') throw new Unsupported('"nullable" must be true or false.');
  const fail = (message: string) => { if (errors.length < MAX_ERRORS) errors.push(`${at}: ${message}`); };

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.every((t) => typeof t === 'string')) throw new Unsupported('"type" must be text.');
    const allowed = [...(types as string[]), ...(schema.nullable === true ? ['null'] : [])];
    if (!allowed.some((t) => typeMatches(value, t))) { fail(`expected ${allowed.join(' or ')}, got ${typeOf(value)}`); return; }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => equal(item, value))) fail('not one of the allowed values');
  if ('const' in schema && !equal(schema.const, value)) fail('does not equal the expected value');

  if (typeof value === 'number') {
    const num = (key: string) => { const n = schema[key]; if (n === undefined) return undefined; if (typeof n !== 'number') throw new Unsupported(`"${key}" must be a number.`); return n; };
    const min = num('minimum'); const max = num('maximum'); const xmin = num('exclusiveMinimum'); const xmax = num('exclusiveMaximum'); const step = num('multipleOf');
    if (min !== undefined && value < min) fail(`below the minimum ${min}`);
    if (max !== undefined && value > max) fail(`above the maximum ${max}`);
    if (xmin !== undefined && value <= xmin) fail(`not above ${xmin}`);
    if (xmax !== undefined && value >= xmax) fail(`not below ${xmax}`);
    if (step !== undefined && step > 0 && Math.abs(value / step - Math.round(value / step)) > 1e-9) fail(`not a multiple of ${step}`);
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && codePoints(value) < schema.minLength) fail(`shorter than ${schema.minLength}`);
    if (typeof schema.maxLength === 'number' && codePoints(value) > schema.maxLength) fail(`longer than ${schema.maxLength}`);
    if (typeof schema.pattern === 'string') {
      const built = safeRegex(schema.pattern);
      if (!built.ok) throw new Unsupported(built.reason);
      if (value.length > MAX_REGEX_INPUT) throw new Unsupported('A value is too long to match a pattern.');
      if (!built.regex.test(value)) fail('does not match the pattern');
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) fail(`fewer than ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) fail(`more than ${schema.maxItems} items`);
    if (schema.items !== undefined) {
      if (Array.isArray(schema.items)) throw new Unsupported('Tuple "items" is not supported.');
      value.forEach((item, index) => check(item, schema.items, `${at}[${index}]`, errors, depth + 1, budget));
    }
  }
  if (isObject(value)) {
    const properties = isObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) if (typeof key === 'string' && !Object.hasOwn(value, key)) fail(`missing required "${key}"`);
    }
    for (const [key, sub] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) check(value[key], sub, `${at}.${key}`, errors, depth + 1, budget);
    }
    if (schema.additionalProperties !== undefined) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(properties, key)) continue;
        check(value[key], schema.additionalProperties, `${at}.${key}`, errors, depth + 1, budget);
      }
    }
  }
  const list = (key: string): unknown[] | undefined => {
    const v = schema[key];
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length === 0) throw new Unsupported(`"${key}" must be a list.`);
    return v;
  };
  const sub = (candidate: unknown) => { const e: string[] = []; check(value, candidate, at, e, depth + 1, budget); return e.length === 0; };
  const allOf = list('allOf'); if (allOf) for (const s of allOf) check(value, s, at, errors, depth + 1, budget);
  const anyOf = list('anyOf'); if (anyOf && !anyOf.some(sub)) fail('matches none of the options');
  const oneOf = list('oneOf'); if (oneOf && oneOf.filter(sub).length !== 1) fail('does not match exactly one option');
  if (schema.not !== undefined && sub(schema.not)) fail('matches a schema it must not match');
}

export function validateJsonSchema(value: unknown, schema: unknown): SchemaOutcome {
  const errors: string[] = [];
  try {
    check(value, schema, '$', errors, 0);
  } catch (error) {
    if (error instanceof Unsupported) return { kind: 'unsupported', reason: error.message };
    throw error;
  }
  return errors.length === 0 ? { kind: 'valid' } : { kind: 'invalid', errors: errors.slice(0, MAX_ERRORS) };
}
