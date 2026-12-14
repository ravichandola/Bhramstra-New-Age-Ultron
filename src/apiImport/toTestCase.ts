import type { ApiSuiteItem } from '../apiRun/types';
import type { TestCase } from '../testcase/types';
import type { ApiRequest, ApiScenario } from './generate/types';
import { fingerprint } from './hash';
import { placeholder } from './secrets';
import type { ApiInventory, ApiOperation } from './types';

/**
 * Adapter from a scenario to the project's own `TestCase`, so review, editing, sharing, manual suites and
 * export work unchanged. An API case has one step and no recording.
 */

export const API_CASE_PREFIX = 'api-';
export const isApiCase = (tc: Pick<TestCase, 'id'>): boolean => tc.id.startsWith(API_CASE_PREFIX);

export interface GeneratedCase {
  testCase: TestCase;
  /** The same scenario as something a machine can run. */
  item: ApiSuiteItem;
  operationKey: string;
  needsReview: string[];
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const plain = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

function requestLine(operation: ApiOperation, request: ApiRequest): string {
  const path = operation.path.replace(/(?<!\{)\{([\w.-]+)\}(?!\})/g, (_, name: string) => {
    const value = request.pathValues[name];
    return value === undefined || value === '' ? placeholder(name) : plain(value);
  });
  const query = Object.entries(request.query).map(([name, value]) => `${name}=${plain(value)}`).join('&');
  return `${operation.method} {{baseUrl}}${path}${query ? `?${query}` : ''}`;
}

function requestText(operation: ApiOperation, request: ApiRequest): string {
  const lines = [`Send ${requestLine(operation, request)}`];
  const headers = Object.entries(request.headers);
  if (headers.length) lines.push(`Headers: ${headers.map(([n, v]) => `${n}: ${plain(v)}`).join('; ')}`);
  if (request.body !== undefined) lines.push(`Body (${operation.body?.contentType ?? 'application/json'}): ${plain(request.body)}`);
  return lines.join('\n');
}

function expectedText(scenario: ApiScenario): string {
  const { status, contentType, checks } = scenario.expected;
  return [
    ...(status ? [`Status ${status}`] : []),
    ...(contentType ? [`Content type ${contentType}`] : []),
    ...checks,
    ...scenario.needsReview.map((why) => `Needs review: ${why}`),
  ].join('\n') || 'Needs review: the file documents no expected result.';
}

export function toTestCase(inventory: ApiInventory, operation: ApiOperation, scenario: ApiScenario, now: number): GeneratedCase {
  const id = `${API_CASE_PREFIX}${fingerprint([inventory.sourceKey, operation.key, scenario.id].join('\n'))}`;
  // Importers already redacted every value from the file; what the rules add is test data, not a credential.
  const action = requestText(operation, scenario.request);
  const expected = expectedText(scenario);
  const variables = [...new Set([...action.matchAll(/\{\{([^{}]+)\}\}/g)].map((m) => m[1]!))];
  const objective = [
    `Scenario: ${scenario.title}`,
    `Operation: ${operation.method} ${operation.path}${operation.operationId ? ` (${operation.operationId})` : ''}`,
    ...(operation.folder.length ? [`Folder or tag: ${operation.folder.join(' / ')}`] : []),
    `Source: ${inventory.formatLabel} “${inventory.title}” at ${operation.location}`,
    `Evidence: ${scenario.evidence.join('; ')}`,
  ].join('\n');
  const preconditions = [
    `Set these values in your test environment: ${variables.join(', ')}`,
    ...(operation.auth.length ? [`Authentication: ${operation.auth.join(', ')}. Use your own credentials; none are stored here.`] : []),
    ...(inventory.servers.length ? [`Documented servers: ${inventory.servers.join(', ')}`] : []),
  ].join('\n');
  const assertions = operation.assertions;
  const headers = assertions.flatMap((a) => (a.header ? [a.header] : []));
  const fields = assertions.flatMap((a) => (a.field ? [a.field] : []));
  const maxMs = assertions.find((a) => a.maxMs)?.maxMs;
  const succeeds = scenario.kind === 'happy';
  const declared = operation.body?.schema;
  const item: ApiSuiteItem = {
    id,
    title: clip(`${operation.method} ${operation.path}: ${scenario.title}`, 200),
    operationKey: operation.key,
    kind: scenario.kind,
    method: operation.method,
    path: operation.path,
    ...scenario.request,
    ...(operation.body ? { contentType: operation.body.contentType } : {}),
    ...(scenario.authMode ? { authMode: scenario.authMode } : {}),
    ...(operation.auth.length ? { secured: true } : {}),
    ...(declared?.properties ? { sends: Object.keys(declared.properties) } : {}),
    expect: {
      ...(scenario.expected.status ? { status: scenario.expected.status } : {}),
      ...(scenario.expected.contentType ? { contentType: scenario.expected.contentType } : {}),
      ...(scenario.expected.schema ? { schema: scenario.expected.schema } : {}),
      // Assertions of a Postman test script are about the call that succeeds.
      ...(succeeds && headers.length ? { headers } : {}),
      ...(succeeds && fields.length ? { fields } : {}),
      ...(succeeds && maxMs ? { maxMs } : {}),
      ...(scenario.robust ? { robust: true } : {}),
    },
  };
  return {
    item,
    operationKey: operation.key,
    needsReview: scenario.needsReview,
    testCase: {
      id,
      sessionId: id,
      title: clip(`${operation.method} ${operation.path}: ${scenario.title}`, 200),
      objective: clip(objective, 4900),
      preconditions: clip(preconditions, 4900),
      status: 'draft',
      generatedAt: now,
      sourceFingerprint: fingerprint(`${action}\n${expected}`),
      steps: [
        { id: `${id}-1`, step: 1, action, expected, assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false },
      ],
    },
  };
}
