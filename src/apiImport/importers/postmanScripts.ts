import { redactText, redactValue } from '../secrets';
import type { ApiAssertion } from '../types';

/**
 * Reads the declarative assertions of a Postman test script as text. The script is never executed. Anything that
 * is not one of these shapes is returned in `unsupported` for a person to read.
 */

const LITERAL = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false|null)`;
const unquote = (literal: string) => literal.replace(/^["']|["']$/g, '');

const RULES: { pattern: RegExp; read(m: RegExpMatchArray): ApiAssertion }[] = [
  { pattern: /^pm\.response\.to\.have\.status\((\d{3})\)$/, read: (m) => ({ text: `Status is ${m[1]}`, status: Number(m[1]) }) },
  { pattern: /^pm\.expect\(pm\.response\.code\)\.to\.(?:equal|eql|eq)\((\d{3})\)$/, read: (m) => ({ text: `Status is ${m[1]}`, status: Number(m[1]) }) },
  { pattern: /^tests\[.+\]\s*=\s*responseCode\.code\s*===?\s*(\d{3})$/, read: (m) => ({ text: `Status is ${m[1]}`, status: Number(m[1]) }) },
  { pattern: /^pm\.response\.to\.be\.(?:ok)$/, read: () => ({ text: 'Status is 200', status: 200 }) },
  { pattern: /^pm\.response\.to\.be\.success$/, read: () => ({ text: 'Status is 2xx' }) },
  { pattern: /^pm\.response\.to\.be\.json$/, read: () => ({ text: 'Response body is JSON' }) },
  { pattern: /^pm\.response\.to\.have\.header\(["']([^"']+)["']\)$/, read: (m) => ({ text: `Response has header ${m[1]}`, header: m[1]! }) },
  { pattern: /^pm\.expect\(pm\.response\.responseTime\)\.to\.be\.(?:below|lessThan)\((\d+)\)$/, read: (m) => ({ text: `Response time is below ${m[1]} ms`, maxMs: Number(m[1]) }) },
  {
    pattern: new RegExp(String.raw`^pm\.expect\((?:pm\.response\.json\(\)|jsonData)\.([\w.]+)\)\.to\.(?:equal|eql|eq)\(${LITERAL}\)$`),
    read: (m) => {
      const value = redactValue(m[1]!.split('.').at(-1)!, /^["']/.test(m[2]!) ? unquote(m[2]!) : JSON.parse(m[2]!));
      return { text: `Response field ${m[1]} equals ${String(value)}`, field: { path: m[1]!, equals: value } };
    },
  },
];

/** Lines that only wrap or prepare assertions. */
const WRAPPER = /^(pm\.test\(.*(function\s*\(\)|\(\)\s*=>)\s*\{|\}\s*\)?|(const|let|var)\s+\w+\s*=\s*(pm\.response\.json\(\)|JSON\.parse\(responseBody\))|\/\/.*)?$/;
const CONTROL_FLOW = /(^|[^\w.])(if|for|while|switch|try)\s*[({]|\.forEach\(/;

export function readTestScript(lines: readonly string[]): { assertions: ApiAssertion[]; unsupported: string[] } {
  const statements = lines
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\n|;\s*/)
    .map((line) => line.trim().replace(/;$/, ''))
    .filter(Boolean);
  // With a branch or a loop there is no telling whether an assertion applies, so none is claimed.
  if (statements.some((s) => CONTROL_FLOW.test(s))) return { assertions: [], unsupported: ['The test script has conditions or loops.'] };

  const assertions: ApiAssertion[] = [];
  const unsupported: string[] = [];
  for (const statement of statements) {
    // `pm.test("name", () => pm.response.to.have.status(200))` on one line.
    const oneLine = statement.match(/^pm\.test\(.*?(?:=>|function\s*\(\)\s*\{)\s*(.+?)\s*\}?\)$/)?.[1];
    const body = oneLine ?? statement;
    const rule = RULES.find((r) => r.pattern.test(body));
    if (rule) assertions.push(rule.read(body.match(rule.pattern)!));
    else if (!WRAPPER.test(body)) unsupported.push(`Unsupported test script line: ${redactText(body).slice(0, 120)}`);
  }
  return { assertions, unsupported };
}
