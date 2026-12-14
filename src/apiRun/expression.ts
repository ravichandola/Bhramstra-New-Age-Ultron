/**
 * Business rules such as `total == sum(items[*].price * items[*].qty)` or `request.qty <= stock`. Parsed here
 * and never handed to `eval`: a rule can only read the response and the request and compare.
 */

type Node = (scope: Record<string, unknown>) => unknown;

const TOKEN = /\s*(\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\$?[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*|\[\*\]|\[\d+\])*|==|!=|<=|>=|&&|\|\||[-+*/<>(),!])/y;

function tokens(source: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  const text = source.trimEnd();
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) throw new Error(`Cannot read the rule at “${text.slice(at, at + 12).trim()}”.`);
    out.push(match[1]!);
  }
  return out;
}

function read(scope: unknown, path: string[]): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return scope;
  if (head === '*') return Array.isArray(scope) ? scope.map((item) => read(item, rest)) : undefined;
  return scope !== null && typeof scope === 'object' && Object.hasOwn(scope, head) ? read((scope as Record<string, unknown>)[head], rest) : undefined;
}

const number = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() && !Number.isNaN(Number(v))) return Number(v);
  throw new Error('A value the rule needs is missing or is not a number.');
};

/** Arithmetic on two lists works item by item. */
const arithmetic = (op: (a: number, b: number) => number) => (a: unknown, b: unknown): unknown => {
  if (Array.isArray(a) || Array.isArray(b)) {
    const size = Array.isArray(a) ? a.length : (b as unknown[]).length;
    return Array.from({ length: size }, (_, i) => op(number(Array.isArray(a) ? a[i] : a), number(Array.isArray(b) ? b[i] : b)));
  }
  return op(number(a), number(b));
};

const equal = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a !== undefined && JSON.stringify(a) === JSON.stringify(b));

const BINARY: Record<string, [number, (a: unknown, b: unknown) => unknown]> = {
  '||': [1, (a, b) => Boolean(a) || Boolean(b)],
  '&&': [2, (a, b) => Boolean(a) && Boolean(b)],
  '==': [3, equal],
  '!=': [3, (a, b) => !equal(a, b)],
  '<': [3, (a, b) => number(a) < number(b)],
  '>': [3, (a, b) => number(a) > number(b)],
  '<=': [3, (a, b) => number(a) <= number(b)],
  '>=': [3, (a, b) => number(a) >= number(b)],
  '+': [4, arithmetic((a, b) => a + b)],
  '-': [4, arithmetic((a, b) => a - b)],
  '*': [5, arithmetic((a, b) => a * b)],
  '/': [5, arithmetic((a, b) => a / b)],
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
const FUNCTIONS: Record<string, (v: unknown) => unknown> = {
  sum: (v) => list(v).reduce<number>((total, x) => total + number(x), 0),
  len: (v) => (Array.isArray(v) || typeof v === 'string' ? v.length : number(undefined)),
  min: (v) => Math.min(...list(v).map(number)),
  max: (v) => Math.max(...list(v).map(number)),
};

export function compile(source: string): Node {
  const stream = tokens(source);
  let at = 0;
  const expect = (token: string) => {
    if (stream[at++] !== token) throw new Error(`The rule needs “${token}” here.`);
  };

  const primary = (): Node => {
    const token = stream[at++];
    if (token === undefined) throw new Error('The rule ends too early.');
    if (token === '(') {
      const inner = expression(0);
      expect(')');
      return inner;
    }
    if (token === '!') {
      const inner = primary();
      return (s) => !inner(s);
    }
    if (token === '-') {
      const inner = primary();
      return (s) => -number(inner(s));
    }
    if (/^\d/.test(token)) return () => Number(token);
    if (/^["']/.test(token)) return () => token.slice(1, -1);
    if (token === 'true' || token === 'false') return () => token === 'true';
    if (token === 'null') return () => null;
    if (stream[at] === '(' && Object.hasOwn(FUNCTIONS, token)) {
      at += 1;
      const argument = expression(0);
      expect(')');
      return (s) => FUNCTIONS[token]!(argument(s));
    }
    if (!/^\$?[A-Za-z_]/.test(token)) throw new Error(`Unexpected “${token}” in the rule.`);
    const path = token.replace(/\[(\*|\d+)\]/g, '.$1').split('.');
    return (s) => read(s, path);
  };

  const expression = (level: number): Node => {
    let left = primary();
    for (;;) {
      const operator = BINARY[stream[at] ?? ''];
      if (!operator || operator[0] <= level) return left;
      at += 1;
      const [a, b] = [left, expression(operator[0])];
      left = (s) => operator[1](a(s), b(s));
    }
  };

  const node = expression(0);
  if (at !== stream.length) throw new Error(`Unexpected “${stream[at]}” in the rule.`);
  return node;
}

/** The fields of the response are in scope by name; the request body is `request`; a list response is `response`. */
export function holds(source: string, response: unknown, request: unknown): boolean {
  const fields = response && typeof response === 'object' && !Array.isArray(response) ? (response as Record<string, unknown>) : {};
  return compile(source)({ ...fields, response, request }) === true;
}
