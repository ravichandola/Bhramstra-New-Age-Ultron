// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateTestCase } from '../../testcase/validate';
import { generateCases, importApiText, requiredValues } from '../index';
import { planSave } from '../savePlan';
import { isSecretName } from '../secrets';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const openapi = () => importApiText(fixture('payments.openapi.yaml'));
const postman = () => importApiText(fixture('shop.postman.json'));
const casesOf = (inventory: ReturnType<typeof openapi>) => generateCases(inventory, new Set(inventory.operations.map((o) => o.key)), 1000);
const text = (value: unknown) => JSON.stringify(value);

const network = vi.fn(() => {
  throw new Error('import and generation must not use the network');
});
beforeEach(() => vi.stubGlobal('fetch', network));
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('OpenAPI', () => {
  it('lists operations and flags the external reference without fetching it', () => {
    const inventory = openapi();
    expect(inventory.operations.map((o) => o.key)).toEqual(['POST /payments', 'GET /payments/{paymentId}']);
    expect(inventory.operations[0]).toMatchObject({ operationId: 'createPayment', folder: ['payments'], auth: ['bearerAuth (bearer)'] });
    expect(inventory.issues).toContainEqual(expect.objectContaining({ kind: 'unsupported', reason: expect.stringContaining('./other.yaml') }));
    expect(requiredValues(inventory.operations[1]!)).toEqual(['baseUrl', 'paymentId']);
  });

  it('generates the documented boundary at and below the minimum', () => {
    const cases = casesOf(openapi());
    const titled = (part: string) => cases.find((c) => c.testCase.title.includes(part))!;
    const at = titled('amount at the minimum 1');
    expect(at.testCase.steps[0]!.action).toContain('"amount":1');
    expect(at.testCase.steps[0]!.expected).toContain('Status 201');
    expect(at.needsReview).toEqual([]);
    const below = titled('amount below the minimum 1');
    expect(below.testCase.steps[0]!.action).toContain('"amount":0');
    expect(below.testCase.steps[0]!.expected).toContain('Needs review: The status and body of the error response are not documented.');
    expect(below.testCase.steps[0]!.expected).not.toMatch(/Status \d/);
  });

  it('covers missing, wrong type and enum, and never invents an id', () => {
    const titles = casesOf(openapi()).map((c) => c.testCase.title);
    expect(titles).toEqual(expect.arrayContaining([
      'POST /payments: missing required body field amount',
      'POST /payments: amount has the wrong type ("not-a-number")',
      'POST /payments: currency is not one of the allowed values',
      'GET /payments/{paymentId}: missing required query parameter expand',
    ]));
    const get = casesOf(openapi()).find((c) => c.testCase.title === 'GET /payments/{paymentId}: valid request succeeds')!;
    expect(get.testCase.steps[0]!.action).toContain('/payments/{{paymentId}}?expand=none');
    expect(get.needsReview.join()).toContain('existing id is needed');
  });

  it('gives the same cases for the same input, which the existing validation accepts', () => {
    expect(casesOf(openapi())).toEqual(casesOf(openapi()));
    for (const { testCase } of casesOf(openapi())) expect(validateTestCase(testCase).canSubmitForReview).toBe(true);
    expect(text(casesOf(openapi()))).not.toContain('sk_live_');
  });
});

describe('Swagger 2.0', () => {
  it('reads body and form parameters', () => {
    const inventory = importApiText(`
swagger: "2.0"
info: { title: Old, version: "1" }
definitions:
  User: { type: object, required: [email], properties: { email: { type: string, format: email } } }
paths:
  /users:
    post:
      parameters: [{ in: body, name: user, required: true, schema: { $ref: "#/definitions/User" } }]
      responses: { "200": { description: ok }, "400": { description: bad } }
  /login:
    post:
      consumes: [application/x-www-form-urlencoded]
      parameters: [{ in: formData, name: password, type: string, required: true }]
      responses: { "200": { description: ok } }
`);
    expect(inventory.formatLabel).toBe('Swagger 2.0');
    const cases = casesOf(inventory);
    const format = cases.find((c) => c.testCase.title.endsWith('email is not a valid email'))!;
    expect(format.testCase.steps[0]!.expected).toContain('Status 400');
    expect(cases.find((c) => c.testCase.title === 'POST /login: valid request succeeds')!.testCase.steps[0]!.action).toContain('{{password}}');
  });
});

describe('Postman', () => {
  it('keeps nested folders, saved examples and requests that share a method and path', () => {
    const inventory = postman();
    expect(inventory.operations.map((o) => [o.folder.join('/'), o.name])).toEqual([
      ['Orders/Admin', 'Get order'],
      ['Orders', 'Create order'],
      ['Orders', 'Create order (bulk)'],
    ]);
    expect(inventory.operations[0]!.examples.map((e) => e.name)).toEqual(['Found', 'Missing']);
    expect(inventory.issues).toContainEqual({ kind: 'skipped', location: 'item[0].item[3]', reason: '"Empty entry" has no request.' });
  });

  it('reads declarative assertions and reports other script lines', () => {
    const inventory = postman();
    expect(inventory.operations[0]!.assertions).toEqual([{ text: 'Status is 200', status: 200 }]);
    expect(inventory.issues.map((i) => i.reason).join()).toContain('pm.environment.set');
    const happy = casesOf(inventory).find((c) => c.testCase.title === 'GET /orders/{orderId}: valid request succeeds')!;
    expect(happy.testCase.steps[0]!.expected).toContain('Status 200');
  });

  it('keeps variables as placeholders and every credential out', () => {
    const inventory = postman();
    const everything = text([inventory, casesOf(inventory)]);
    for (const secret of ['live-secret-value', 'abc123secret', 'hunter2', 'eyJhbGci']) expect(everything).not.toContain(secret);
    expect(everything).toContain('{{qty}}');
    expect(requiredValues(inventory.operations[0]!)).toEqual(expect.arrayContaining(['baseUrl', 'orderId', 'api_key']));
  });
});

describe('malformed input', () => {
  it.each([
    ['{\n  "openapi": "3.0.0",\n}', /not valid JSON.*line \d/],
    ['openapi: 3.0.0\npaths: [unclosed', /not valid YAML.*line \d/],
    ['name: just some file', /not a Postman collection/],
    ['', /empty/],
  ])('explains %j', (input, message) => {
    expect(() => importApiText(input)).toThrow(message);
  });

  it('never quotes the file in an error', () => {
    expect(() => importApiText('{"password": "hunter2" oops}')).toThrow(/^((?!hunter2).)*$/);
  });
});

describe('secret field names', () => {
  it('matches credential fields and not words that merely contain the letters', () => {
    for (const name of ['password', 'apiKey', 'x-auth-token', 'userPin', 'ssn', 'client_secret']) expect(isSecretName(name)).toBe(true);
    for (const name of ['businessName', 'classNumber', 'shippingAddress', 'footprint']) expect(isSecretName(name)).toBe(false);
  });

  it('keeps the generated length in a boundary case on a password', () => {
    const inventory = importApiText(`
openapi: 3.0.0
info: { title: A, version: "1" }
paths:
  /signup:
    post:
      requestBody: { content: { application/json: { schema: { type: object, required: [password], properties: { password: { type: string, minLength: 3 } } } } } }
      responses: { "201": { description: ok } }
`);
    const below = casesOf(inventory).find((c) => c.testCase.title.includes('below the minimum length'))!;
    expect(below.testCase.steps[0]!.action).toContain('"password":"aa"');
  });
});

describe('re-import', () => {
  it('adds nothing, and keeps the saved case when the file changed', () => {
    const first = casesOf(openapi()).map((c) => c.testCase);
    const edited = first.map((tc, i) => (i === 0 ? { ...tc, title: 'My title' } : tc));
    expect(planSave(first, edited)).toMatchObject({ add: [], changed: [] });

    const newer = importApiText(fixture('payments.openapi.yaml').replace('"201":', '"200":'));
    const plan = planSave(casesOf(newer).map((c) => c.testCase), edited);
    expect(plan.add).toEqual([]);
    expect(plan.changed.map((tc) => tc.title)).toContain('My title');
  });
});
