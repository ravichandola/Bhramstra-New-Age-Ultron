import type { ApiOperation, ApiResponse, SchemaNode } from '../types';
import type { Expectation } from './types';

export interface Outcome {
  expected: Expectation;
  evidence: string[];
  needsReview: string[];
}

const describe = (schema: SchemaNode): string =>
  schema.type ? (schema.type === 'array' && schema.items?.type ? `array of ${schema.items.type}` : schema.type) : 'any';

/** Plain assertions for a documented response schema; nothing the schema does not say. */
function schemaChecks(schema: SchemaNode): string[] {
  const target = schema.type === 'array' && schema.items ? schema.items : schema;
  const prefix = target === schema ? 'Body' : 'Each item';
  const checks = schema.type ? [`Body is ${/^[aeio]/.test(schema.type) ? 'an' : 'a'} ${schema.type}`] : [];
  if (target.required?.length) checks.push(`${prefix} has the fields: ${target.required.join(', ')}`);
  const typed = Object.entries(target.properties ?? {}).filter(([, s]) => s.type).slice(0, 15);
  if (typed.length) checks.push(`${prefix} field types: ${typed.map(([n, s]) => `${n} (${describe(s)})`).join(', ')}`);
  return checks;
}

function fromResponse(response: ApiResponse): Outcome {
  const unresolved = response.schema?.unresolved ?? response.schema?.items?.unresolved;
  return {
    expected: {
      status: response.status,
      ...(response.contentType ? { contentType: response.contentType } : {}),
      checks: response.schema ? schemaChecks(response.schema) : [],
      ...(response.schema ? { schema: response.schema } : {}),
    },
    evidence: [`Documented ${response.status} response`],
    needsReview: unresolved ? [`The response schema is in another file (${unresolved}).`] : [],
  };
}

/** What a valid request should get back. */
export function successOutcome(operation: ApiOperation): Outcome {
  const success = operation.responses.filter((r) => /^2(\d\d|XX)$/i.test(r.status)).sort((a, b) => a.status.localeCompare(b.status));
  const asserted = operation.assertions.find((a) => a.status && a.status < 300)?.status;
  const saved = [...new Set(operation.examples.map((e) => e.status).filter((s): s is number => !!s && s < 300))];
  const checks = operation.assertions.map((a) => a.text);
  const evidence = operation.assertions.length ? ['Postman test script (read, not run)'] : [];

  const documented = success[0];
  if (documented) {
    const out = fromResponse(documented);
    return { ...out, expected: { ...out.expected, checks: [...out.expected.checks, ...checks] }, evidence: [...out.evidence, ...evidence] };
  }
  const status = asserted ?? (saved.length === 1 ? saved[0] : undefined);
  return {
    expected: { ...(status ? { status: String(status) } : {}), checks },
    evidence: [...evidence, ...(status && !asserted ? [`Saved example with status ${status}`] : [])],
    needsReview: status || checks.includes('Status is 2xx') ? [] : ['The success status and body are not documented.'],
  };
}

/** What a request that breaks a documented constraint should get back. Never guessed. */
export function errorOutcome(operation: ApiOperation): Outcome {
  // Only the two statuses that mean "your input is wrong"; a 401 or 404 says nothing about a bad value.
  const found = operation.responses.find((r) => r.status === '400') ?? operation.responses.find((r) => r.status === '422');
  if (found) return fromResponse(found);
  return { expected: { checks: [] }, evidence: [], needsReview: ['The status and body of the error response are not documented.'] };
}
