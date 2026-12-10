#!/usr/bin/env node
// Design-token guardrail: fails when a hard-coded colour appears in app code outside packages/ui.
//
//   pnpm lint:design            check src/ and admin/src/ against scripts/design-tokens-baseline.json
//   pnpm lint:design --update   lower the baseline after removing colours (never raises it)
//
// Colours belong in packages/ui/src/tokens.css; apps use them through var(--…) or the Tailwind theme
// (bg-card, text-muted, …). The baseline lists the colours that were already there when this check was added,
// per file, so CI passes today and the number can only go down. Dependency-free on purpose: the repo has no
// ESLint or Stylelint, and one regex pass over .ts/.tsx/.css covers both TypeScript strings and CSS.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOTS = ['src', 'admin/src'];
export const EXTENSIONS = ['.ts', '.tsx', '.css'];
export const TOKENS_HINT = 'use a token from packages/ui/src/tokens.css';

/** Test files, fixtures and generated output are never scanned. */
const SKIP_DIRS = new Set(['node_modules', '__tests__', '__mocks__', '__screenshots__', 'test', 'tests', 'fixtures', '.output', '.wxt', 'dist', 'generated']);
const SKIP_FILE = /(\.test|\.spec|\.stories)\.(ts|tsx)$|\.d\.ts$|\.generated\.|\.gen\./;

const FN_NAMES = 'rgba?|hsla?|hwb|lab|lch|oklab|oklch';

/**
 * A hex colour (#abc, #abcd, #aabbcc, #aabbccdd) not preceded by a word character or & (so HTML entities like
 * &#123; and identifiers are not colours), and a colour function whose arguments are literal (rgb(0 0 0)).
 * rgb(var(--x) / 0.5) builds a colour from a token, so a function with var( inside is allowed.
 */
const COLOUR = new RegExp(String.raw`(?<![\w&#/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:${FN_NAMES})\(`, 'g');

/** Blank out text while keeping its newlines, so line numbers stay right. */
function blank(text) {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * Removes what is never a UI colour: comments, data URIs (inline images, escaped SVG) and SVG path data (d="…").
 * The text keeps its length and newlines.
 */
export function stripIgnored(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:\\'"`\w])(\/\/[^\n]*)/g, (_m, lead, comment) => lead + blank(comment))
    .replace(/(["'`])data:[\w.+-]+\/[^\n]*?\1/g, (m, quote) => quote + blank(m.slice(1, -1)) + quote)
    .replace(/data:[\w.+-]+\/[\w.+-]+[^'"`)\s]*/g, blank)
    .replace(/(\bd=\{?)(["'`])([Mm][^"'`]*)\2/g, (_m, lead, quote, body) => lead + quote + blank(body) + quote);
}

/** Reads the colour function call from its opening bracket to the matching close (or the end of the line). */
function readCall(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    } else if (ch === '\n') break;
  }
  return text.slice(start, text.indexOf('\n', start) === -1 ? undefined : text.indexOf('\n', start));
}

/** Every hard-coded colour in one file's source: { line, column, text, kind }. */
export function findColours(source) {
  const text = stripIgnored(source);
  const found = [];
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') lineStarts.push(i + 1);
  const position = (index) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: index - lineStarts[lo] + 1 };
  };
  for (const match of text.matchAll(COLOUR)) {
    let value = match[0];
    if (value.endsWith('(')) {
      value = readCall(text, match.index);
      if (/\bvar\(/.test(value)) continue;
    }
    // A Tailwind arbitrary value such as bg-[#123456] or text-[rgb(1_2_3)]: name the class, it is easier to find.
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    const arbitrary = /([\w:-]+-\[)[^\]\s'"`]*$/.exec(before);
    const kind = arbitrary ? 'Tailwind arbitrary colour' : value.startsWith('#') ? 'hex colour' : 'colour function';
    const at = arbitrary ? match.index - (before.length - arbitrary.index) : match.index;
    found.push({ ...position(at), text: arbitrary ? `${before.slice(arbitrary.index)}${value}]` : value, kind });
  }
  return found;
}

/** The files to scan, relative to the repo root, with forward slashes. */
export function listFiles(root, roots = ROOTS) {
  const out = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(child);
      } else if (EXTENSIONS.includes(path.extname(entry.name)) && !SKIP_FILE.test(entry.name)) {
        out.push(child);
      }
    }
  };
  for (const r of roots) walk(r);
  return out.sort();
}

/** Scans the tree: { counts: { file: n }, findings: { file: [...] } }, minus the files the baseline exempts. */
export function scan(root, baseline, roots = ROOTS) {
  const exempt = baseline.exempt ?? {};
  const counts = {};
  const findings = {};
  for (const file of listFiles(root, roots)) {
    if (file.startsWith('packages/ui/') || Object.hasOwn(exempt, file)) continue;
    const found = findColours(readFileSync(path.join(root, file), 'utf8'));
    if (found.length) {
      counts[file] = found.length;
      findings[file] = found;
    }
  }
  return { counts, findings };
}

/**
 * Compares a scan with the baseline. `errors` fail the check (new colours, a baseline entry for a file that
 * does not exist); `lower` lists files that now have fewer colours than the baseline allows.
 */
export function compare({ counts, findings }, baseline, fileExists = () => true) {
  const allowed = baseline.files ?? {};
  const errors = [];
  const lower = [];
  for (const [file, count] of Object.entries(counts)) {
    const max = allowed[file] ?? 0;
    if (count > max) errors.push({ file, count, max, findings: findings[file] ?? [] });
    else if (count < max) lower.push({ file, count, max });
  }
  for (const [file, max] of Object.entries(allowed)) {
    if (counts[file]) continue;
    if (!fileExists(file)) errors.push({ file, count: 0, max, missing: true, findings: [] });
    else if (max > 0) lower.push({ file, count: 0, max });
  }
  for (const file of Object.keys(baseline.exempt ?? {})) {
    if (!fileExists(file)) errors.push({ file, count: 0, max: 0, missing: true, exempt: true, findings: [] });
  }
  return { errors, lower };
}

export function formatReport({ errors, lower }, baselinePath = 'scripts/design-tokens-baseline.json') {
  const lines = [];
  for (const e of errors) {
    if (e.missing) {
      lines.push(`${e.file}: listed in ${baselinePath} ${e.exempt ? 'under "exempt"' : 'under "files"'} but the file does not exist. Remove the entry.`);
      continue;
    }
    const allowance = e.max ? `${e.count} hard-coded colours, the baseline allows ${e.max}` : `${e.count} hard-coded ${e.count === 1 ? 'colour' : 'colours'}`;
    lines.push(`${e.file}: ${allowance}.`);
    for (const f of e.findings) lines.push(`  ${e.file}:${f.line}:${f.column}  ${f.kind} ${f.text}  -> ${TOKENS_HINT}`);
  }
  for (const l of lower) {
    lines.push(`${l.file}: down to ${l.count} from ${l.max}. Lower the baseline: run \`pnpm lint:design --update\` and commit ${baselinePath}.`);
  }
  return lines.join('\n');
}

/** The baseline after --update: counts lowered to what is there now, clean files removed. Never raises a count. */
export function lowered(baseline, counts) {
  const files = {};
  for (const [file, max] of Object.entries(baseline.files ?? {})) {
    const now = Math.min(max, counts[file] ?? 0);
    if (now > 0) files[file] = now;
  }
  return { ...baseline, files };
}

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const baselinePath = path.join(root, 'scripts/design-tokens-baseline.json');
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const result = scan(root, baseline);
  const exists = (file) => {
    try {
      readFileSync(path.join(root, file));
      return true;
    } catch {
      return false;
    }
  };
  const report = compare(result, baseline, exists);

  if (process.argv.includes('--update')) {
    const next = lowered(baseline, result.counts);
    writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`Baseline lowered: ${Object.values(next.files).reduce((a, b) => a + b, 0)} colours in ${Object.keys(next.files).length} files.`);
    const rising = report.errors.filter((e) => !e.missing);
    if (rising.length) {
      console.error(`\nNot raised (--update only lowers the baseline):\n${formatReport({ errors: rising, lower: [] })}`);
      process.exit(1);
    }
    return;
  }

  const text = formatReport(report);
  if (report.errors.length) {
    console.error(`Hard-coded colours outside packages/ui:\n\n${text}\n\nColours live only in packages/ui/src/tokens.css. Use var(--token) or a theme class (bg-card, text-muted, border-line, text-danger, …). See docs/ux-rules.md.`);
    process.exit(1);
  }
  if (report.lower.length) console.log(text);
  const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
  console.log(`Design tokens: no new hard-coded colours (${total} left in the baseline across ${Object.keys(result.counts).length} files).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
