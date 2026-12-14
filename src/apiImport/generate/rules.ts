import type { SchemaNode } from '../types';
import { errorOutcome, successOutcome, type Outcome } from './expectations';
import { fieldsOf, type Field } from './request';
import { MAX_GENERATED_LENGTH, sample, step, text, tidy } from './sample';
import type { ApiRequest, ApiScenario, RuleContext, ScenarioKind, ScenarioRule } from './types';

const scenario = (context: RuleContext, kind: ScenarioKind, id: string, title: string, request: ApiRequest, outcome: Outcome, evidence: string[]): ApiScenario => ({
  id: `${kind}:${id}`,
  kind,
  title,
  request,
  expected: outcome.expected,
  evidence: [...evidence, ...outcome.evidence],
  needsReview: [...context.baseGaps, ...outcome.needsReview],
});

const show = (value: unknown): string => (typeof value === 'string' && value.length > 40 ? `${value.length} characters` : JSON.stringify(value));

export const happyPathRule: ScenarioRule = {
  generate(context) {
    const { operation, base } = context;
    const fromExample = operation.body?.example !== undefined || operation.parameters.some((p) => p.example !== undefined);
    const source = operation.examples.length || fromExample ? 'Request saved in the source file' : 'Request derived from the schema';
    const out = scenario(context, 'happy', 'valid', 'valid request succeeds', base, successOutcome(operation), [source]);
    return [{ ...out, needsReview: [...out.needsReview, ...operation.reviewNotes] }];
  },
};

export const savedExampleRule: ScenarioRule = {
  generate(context) {
    const { operation } = context;
    const seen = new Map<string, number>();
    return operation.examples.map((example) => {
      const nth = (seen.get(example.name) ?? 0) + 1;
      seen.set(example.name, nth);
      const request: ApiRequest = {
        pathValues: example.pathValues,
        query: example.query,
        headers: example.headers,
        ...(example.body !== undefined ? { body: example.body } : {}),
      };
      return {
        id: `example:${example.name}#${nth}`,
        kind: 'example' as const,
        title: `saved example “${example.name}”`,
        request,
        expected: { ...(example.status ? { status: String(example.status) } : {}), ...(example.contentType ? { contentType: example.contentType } : {}), checks: [] },
        evidence: [`Saved Postman example “${example.name}”`],
        needsReview: example.status ? [] : ['The saved example has no response status.'],
      };
    });
  },
};

export const missingRequiredRule: ScenarioRule = {
  generate: (context) =>
    fieldsOf(context.operation)
      .filter((f) => f.required && f.where !== 'header')
      .map((f) =>
        scenario(context, 'missing', f.id, `missing required ${f.where === 'query' ? 'query parameter' : 'body field'} ${f.id.replace(/^\w+\./, '')}`, f.remove(context.base), errorOutcome(context.operation), [`${f.id} is documented as required`]),
      ),
};

/** A value of the wrong type, or undefined when any text would be accepted there. */
function wrongType(field: Field): unknown {
  const { type } = field.schema;
  if (type === 'integer' || type === 'number') return 'not-a-number';
  if (type === 'boolean') return 'not-a-boolean';
  // In a query string or header everything is text already.
  if (field.where !== 'body' || !type) return undefined;
  return type === 'string' ? 12345 : 'not-an-' + type;
}

const BAD_FORMAT: Record<string, string> = {
  email: 'not-an-email',
  uuid: 'not-a-uuid',
  date: '2026-13-45',
  'date-time': 'not-a-date-time',
  uri: 'not a uri',
  url: 'not a url',
  ipv4: '999.999.999.999',
  ipv6: 'not-an-ipv6',
};

export const invalidValueRule: ScenarioRule = {
  generate(context) {
    const out: ApiScenario[] = [];
    for (const field of fieldsOf(context.operation)) {
      const label = field.id.replace(/^\w+\./, '');
      const add = (kind: ScenarioKind, title: string, value: unknown, evidence: string) =>
        out.push(scenario(context, kind, field.id, `${label} ${title}`, field.set(context.base, value), errorOutcome(context.operation), [evidence]));
      const { schema } = field;
      const bad = wrongType(field);
      if (bad !== undefined) add('type', `has the wrong type (${show(bad)})`, bad, `${field.id} is documented as ${schema.type}`);
      const format = schema.format ? BAD_FORMAT[schema.format] : undefined;
      if (format) add('format', `is not a valid ${schema.format}`, format, `${field.id} is documented with format ${schema.format}`);
      if (schema.enum?.length) {
        const numbers = schema.enum.filter((v): v is number => typeof v === 'number');
        const outside = numbers.length === schema.enum.length ? Math.max(...numbers) + 1 : 'not-in-enum';
        add('enum', 'is not one of the allowed values', outside, `${field.id} allows only ${schema.enum.map(show).join(', ')}`);
      }
    }
    return out;
  },
};

interface Probe {
  id: string;
  title: string;
  value: unknown;
  valid: boolean;
  limit: string;
}

function numberProbes(schema: SchemaNode): Probe[] {
  const by = step(schema);
  const ok = (v: number) =>
    (schema.minimum === undefined || (schema.exclusiveMinimum ? v > schema.minimum : v >= schema.minimum)) &&
    (schema.maximum === undefined || (schema.exclusiveMaximum ? v < schema.maximum : v <= schema.maximum));
  return (['minimum', 'maximum'] as const).flatMap((edge) => {
    const limit = schema[edge];
    if (limit === undefined) return [];
    const exclusive = edge === 'minimum' ? schema.exclusiveMinimum : schema.exclusiveMaximum;
    const name = `${exclusive ? 'exclusive ' : ''}${edge} ${limit}`;
    return ([['below', limit - by], ['at', limit], ['above', limit + by]] as const).map(([side, raw]) => {
      const value = tidy(raw);
      return { id: `${edge}.${side}`, title: `${side} the ${name} (${value})`, value, valid: ok(value), limit: name };
    });
  });
}

/** Lengths and item counts: the same three points, with a value of that size. */
function sizeProbes(min: number | undefined, max: number | undefined, unit: string, make: (size: number) => unknown): Probe[] {
  const ok = (n: number) => n >= (min ?? 0) && n <= (max ?? Infinity);
  return ([['min', min], ['max', max]] as const).flatMap(([edge, limit]) => {
    if (limit === undefined || limit >= MAX_GENERATED_LENGTH) return [];
    const name = `${edge}imum ${unit} ${limit}`;
    return ([['below', limit - 1], ['at', limit], ['above', limit + 1]] as const)
      .filter(([, size]) => size >= 0)
      .map(([side, size]) => ({ id: `${edge}${unit}.${side}`, title: `${side} the ${name} (${size})`, value: make(size), valid: ok(size), limit: name }));
  });
}

function probesFor(field: Field): Probe[] {
  const { schema } = field;
  if (schema.type === 'integer' || schema.type === 'number') return numberProbes(schema);
  if (schema.type === 'string' && !schema.pattern && !schema.format && !schema.enum) return sizeProbes(schema.minLength, schema.maxLength, 'length', text);
  if (schema.type === 'array' && (schema.maxItems ?? 0) <= 100 && (schema.minItems ?? 0) <= 100) {
    const item = sample(schema.items, field.name, []);
    return sizeProbes(schema.minItems, schema.maxItems, 'items', (n) => Array.from({ length: n }, () => item));
  }
  return [];
}

export const boundaryRule: ScenarioRule = {
  generate: (context) =>
    fieldsOf(context.operation).flatMap((field) =>
      probesFor(field).map((probe) =>
        scenario(
          context,
          'boundary',
          `${field.id}.${probe.id}`,
          `${field.id.replace(/^\w+\./, '')} ${probe.title}`,
          field.set(context.base, probe.value),
          probe.valid ? successOutcome(context.operation) : errorOutcome(context.operation),
          [`${field.id} has ${probe.limit}`],
        ),
      ),
    ),
};

/** A call that needs signing in has to refuse a caller who does not, or who signs wrongly. */
export const authRule: ScenarioRule = {
  generate: (context) =>
    context.operation.auth.length
      ? (['none', 'invalid'] as const).map((authMode) => ({
          ...scenario(context, 'auth', authMode, authMode === 'none' ? 'without credentials is refused' : 'with wrong credentials is refused', context.base, { expected: { status: '401,403', checks: [] }, evidence: [], needsReview: [] }, ['The operation declares security']),
          needsReview: [],
          authMode,
        }))
      : [],
};

const NO_SUCH_ID = '999999999999';

export const notFoundRule: ScenarioRule = {
  generate(context) {
    const id = context.operation.parameters.find((p) => p.in === 'path');
    if (!id || context.operation.method === 'POST') return [];
    const request = { ...context.base, pathValues: { ...context.base.pathValues, [id.name]: NO_SUCH_ID } };
    return [{
      ...scenario(context, 'notFound', id.name, `an unknown ${id.name} is rejected`, request, { expected: { status: '4XX', checks: [] }, evidence: [], needsReview: [] }, [`${id.name} identifies one record`]),
      needsReview: [],
    }];
  },
};

const HOSTILE: { id: string; title: string; applies(field: Field): boolean; value: unknown }[] = [
  { id: 'null', title: 'is null', applies: (f) => f.where === 'body', value: null },
  { id: 'empty', title: 'is empty', applies: (f) => f.schema.type === 'string' || f.schema.type === 'array', value: '' },
  { id: 'long', title: 'is very long', applies: (f) => f.schema.type === 'string', value: 'a'.repeat(5000) },
  { id: 'special', title: 'holds quotes, markup and symbols', applies: (f) => f.schema.type === 'string', value: `'"<script>\\ ; -- ${'\u00e9\u4e2d\ud83d\ude00'}` },
];

/** Odd input. The file rarely says what should come back, so only a server error is a failure. */
export const robustnessRule: ScenarioRule = {
  generate(context) {
    const robust = (id: string, title: string, request: ApiRequest): ApiScenario => ({
      ...scenario(context, 'robust', id, title, request, { expected: { checks: ['The server does not fail'] }, evidence: [], needsReview: [] }, ['Odd input must not break the server']),
      needsReview: [],
      robust: true,
    });
    const out = fieldsOf(context.operation).flatMap((field) =>
      HOSTILE.filter((h) => h.applies(field)).map((h) =>
        robust(`${field.id}.${h.id}`, `${field.id.replace(/^\w+\./, '')} ${h.title}`, field.set(context.base, field.schema.type === 'array' && h.id === 'empty' ? [] : h.value)),
      ),
    );
    const { body } = context.base;
    if (body && typeof body === 'object' && !Array.isArray(body)) out.push(robust('body.extra', 'an unknown extra field is sent', { ...context.base, body: { ...body, unexpectedField: 'x' } }));
    return out;
  },
};

/** The values worth combining: the ones a field allows. */
function choices(field: Field): unknown[] {
  const { schema } = field;
  if (schema.enum?.length) return schema.enum.slice(0, 8);
  if (schema.type === 'boolean') return [true, false];
  if ((schema.type === 'integer' || schema.type === 'number') && schema.minimum !== undefined && schema.maximum !== undefined && !schema.exclusiveMinimum && !schema.exclusiveMaximum) return [schema.minimum, schema.maximum];
  return [];
}

/**
 * Every pair of values of two fields at least once, with far fewer cases than every combination. Greedy: each new
 * row is built around a pair not yet covered and takes, for the other fields, the values that cover the most.
 */
export function pairwise(sizes: readonly number[], limit = 40): number[][] {
  const open = new Set<string>();
  sizes.forEach((a, i) => sizes.forEach((b, j) => {
    if (j > i) for (let x = 0; x < a; x++) for (let y = 0; y < b; y++) open.add(`${i}:${x}:${j}:${y}`);
  }));
  const rows: number[][] = [];
  while (open.size && rows.length < limit) {
    const [i, x, j, y] = open.values().next().value!.split(':').map(Number) as [number, number, number, number];
    const row: number[] = sizes.map(() => -1);
    row[i] = x;
    row[j] = y;
    sizes.forEach((size, f) => {
      if (row[f] !== -1) return;
      const gain = (v: number) => row.reduce((n, other, g) => n + (other < 0 ? 0 : Number(open.has(g < f ? `${g}:${other}:${f}:${v}` : `${f}:${v}:${g}:${other}`))), 0);
      row[f] = Array.from({ length: size }, (_, v) => v).sort((a, b) => gain(b) - gain(a))[0]!;
    });
    row.forEach((v, f) => row.forEach((w, g) => g > f && open.delete(`${f}:${v}:${g}:${w}`)));
    rows.push(row);
  }
  return rows;
}

export const pairwiseRule: ScenarioRule = {
  generate(context) {
    const varied = fieldsOf(context.operation).map((field) => ({ field, values: choices(field) })).filter((v) => v.values.length > 1).slice(0, 10);
    if (varied.length < 2) return [];
    return pairwise(varied.map((v) => v.values.length)).map((row) => {
      const picked = row.map((index, f) => ({ field: varied[f]!.field, value: varied[f]!.values[index] }));
      const label = picked.map((p) => `${p.field.name}=${show(p.value)}`).join(', ');
      const request = picked.reduce((r, p) => p.field.set(r, p.value), context.base);
      return scenario(context, 'pairwise', label, `combination ${label}`, request, successOutcome(context.operation), ['Each value is documented as allowed']);
    });
  },
};

export type Depth = 'quick' | 'normal' | 'deep';

const QUICK: readonly ScenarioRule[] = [happyPathRule, savedExampleRule, missingRequiredRule];
const NORMAL: readonly ScenarioRule[] = [...QUICK, invalidValueRule, boundaryRule, authRule, notFoundRule];

export const RULES_BY_DEPTH: Record<Depth, readonly ScenarioRule[]> = {
  quick: QUICK,
  normal: NORMAL,
  deep: [...NORMAL, pairwiseRule, robustnessRule],
};

export const DEFAULT_RULES = RULES_BY_DEPTH.normal;
