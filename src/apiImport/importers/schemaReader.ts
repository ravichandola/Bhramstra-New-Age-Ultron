import { isObj, list, num, obj, str, type Obj } from '../object';
import { redactValue } from '../secrets';
import type { ImportIssue, SchemaNode, SchemaType } from '../types';

const TYPES: readonly string[] = ['string', 'number', 'integer', 'boolean', 'object', 'array'];
const MAX_DEPTH = 12;

/**
 * Turns JSON Schema (as OpenAPI and Swagger write it) into `SchemaNode`, following local `$ref`s. External
 * references are reported and never fetched.
 */
export class SchemaReader {
  private readonly done = new Map<string, SchemaNode>();
  private readonly active = new Set<string>();

  constructor(private readonly document: Obj, private readonly issues: ImportIssue[]) {}

  /** The value behind a `$ref`, or the value itself. Undefined when the reference cannot be followed. */
  deref(value: unknown, location: string): Obj | undefined {
    let current = obj(value);
    const seen = new Set<string>();
    while (typeof current.$ref === 'string') {
      const ref = current.$ref;
      const target = seen.has(ref) ? undefined : this.lookup(ref);
      if (!target) {
        this.report(location, ref);
        return undefined;
      }
      seen.add(ref);
      current = target;
    }
    return current;
  }

  read(value: unknown, location: string, depth = 0, name = ''): SchemaNode {
    if (depth > MAX_DEPTH) return { unsupported: 'recursive' };
    const raw = obj(value);
    const ref = str(raw.$ref);
    if (!ref) return this.node(raw, location, depth, name);

    const cached = this.done.get(ref);
    if (cached) return cached;
    if (this.active.has(ref)) return { unsupported: 'recursive' };
    const target = this.lookup(ref);
    if (!target) {
      this.report(location, ref);
      return { unresolved: ref };
    }
    this.active.add(ref);
    const node = this.read(target, ref, depth + 1, name);
    this.active.delete(ref);
    this.done.set(ref, node);
    return node;
  }

  private lookup(ref: string): Obj | undefined {
    if (!ref.startsWith('#/')) return undefined;
    let current: unknown = this.document;
    for (const part of ref.slice(2).split('/')) {
      const key = decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~');
      current = isObj(current) && Object.hasOwn(current, key) ? current[key] : Array.isArray(current) ? current[Number(key)] : undefined;
    }
    return isObj(current) ? current : undefined;
  }

  private report(location: string, ref: string): void {
    const reason = ref.startsWith('#') ? `Reference ${ref} does not exist in the file.` : `External reference ${ref} was not fetched.`;
    if (!this.issues.some((i) => i.location === location && i.reason === reason)) this.issues.push({ kind: 'unsupported', location, reason });
  }

  private node(raw: Obj, location: string, depth: number, name: string): SchemaNode {
    let out: SchemaNode = {};
    for (const [index, part] of list(raw.allOf).entries()) out = merge(out, this.read(part, `${location}.allOf.${index}`, depth + 1, name));

    const declared = Array.isArray(raw.type) ? raw.type.find((t) => t !== 'null') : raw.type;
    const type = TYPES.includes(str(declared)) ? (str(declared) as SchemaType) : raw.properties ? 'object' : raw.items ? 'array' : undefined;
    if (type) out.type = type;
    if (str(raw.format)) out.format = str(raw.format);
    if (Array.isArray(raw.enum)) out.enum = raw.enum.map((v) => redactValue(name, v));
    if (str(raw.pattern)) out.pattern = str(raw.pattern);
    for (const key of ['minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems'] as const) {
      const value = num(raw[key]);
      if (value !== undefined) out[key] = value;
    }
    // Draft 4 writes a flag beside the limit; newer drafts write the limit itself.
    if (raw.exclusiveMinimum === true) out.exclusiveMinimum = true;
    else if (num(raw.exclusiveMinimum) !== undefined) Object.assign(out, { minimum: num(raw.exclusiveMinimum), exclusiveMinimum: true });
    if (raw.exclusiveMaximum === true) out.exclusiveMaximum = true;
    else if (num(raw.exclusiveMaximum) !== undefined) Object.assign(out, { maximum: num(raw.exclusiveMaximum), exclusiveMaximum: true });
    if (raw.example !== undefined) out.example = redactValue(name, raw.example);
    if (raw.default !== undefined) out.default = redactValue(name, raw.default);
    if (raw.readOnly === true) out.readOnly = true;

    if (isObj(raw.properties)) {
      const properties = Object.entries(raw.properties).map(([key, child]) => [key, this.read(child, `${location}.properties.${key}`, depth + 1, key)]);
      out.properties = { ...out.properties, ...Object.fromEntries(properties) };
    }
    const required = list(raw.required).filter((r): r is string => typeof r === 'string');
    if (required.length) out.required = [...new Set([...(out.required ?? []), ...required])];
    if (isObj(raw.items)) out.items = this.read(raw.items, `${location}.items`, depth + 1, name);

    for (const key of ['oneOf', 'anyOf', 'not'] as const) {
      if (raw[key] === undefined) continue;
      out.unsupported = key;
      this.issues.push({ kind: 'unsupported', location, reason: `"${key}" schemas are not taken apart; check these fields by hand.` });
    }
    return out;
  }
}

const merge = (a: SchemaNode, b: SchemaNode): SchemaNode => ({
  ...a,
  ...b,
  ...(a.properties || b.properties ? { properties: { ...a.properties, ...b.properties } } : {}),
  ...(a.required || b.required ? { required: [...new Set([...(a.required ?? []), ...(b.required ?? [])])] } : {}),
});
