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

export const DEFAULT_RULES: readonly ScenarioRule[] = [happyPathRule, savedExampleRule, missingRequiredRule, invalidValueRule, boundaryRule];
