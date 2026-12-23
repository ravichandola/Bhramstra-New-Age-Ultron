import { looksLikeCredentialLiteral } from '@bhramastra/api-contracts';
import { healCandidates, renderBodyLocator, renderLocator } from '../locators/playwright';
import { gestureCall, gestureHelperLines, replayableGesture } from './gestureLines';
import { BASE_BUDGET_MS, RUN_TIMEOUTS, runBudgetMs } from '../regression/limits';
import { pdfCheckLines, pdfHelperLines, PDF_TRACK_LINE } from '../pdf/playwright';
import { validatePdfSpec } from '../pdf/validate';
import { tableCheckLines, tableHelperLines } from '../tables/playwright';
import { validateTableSpec } from '../tables/validate';
import { flowKindOf, VOLATILE_RETURN_PARAM } from '../shared/flowProviders';
import { fieldNameOf } from '../testdata/classify';
import { computeCoverage } from '../regression/coverage';
import { HEAL_ANNOTATION } from '../regression/heal';
import { PII_LABEL, redactSensitiveText, redactTypedValue, SENSITIVE_LABEL } from '../regression/redact';
import { clampDetail, MAX_STEP_DETAILS, STEP_DETAILS_ANNOTATION, type StepDetail } from '../regression/stepDetail';
import { captureLines, dynamicDataHelperLines, findCaptures, signupValues, valueExpression, type DynamicData } from './dynamicData';
import { basicAuthLines, isBasicAuthStep } from '../shared/basicAuth';
import { historyNavigationOfLabel } from '../shared/historyNavigation';
import { brandFooter, brandHeader, escapeHtml, htmlDocument } from '../exporters/brandHtml';
import { ROW_NAME_HEADER } from '../testdata/columns';
import { removedInput } from '../testdata/removed';
import type {
  ActionItem,
  CheckpointItem,
  RecordingSession,
  TestVariable,
} from '../types/session';

export interface ExportPayload {
  schemaVersion: number;
  exportedAt: string;
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}

/** Route a navigation step went to, read from its result (`… → /path`). */
export function navigationRoute(action: Pick<ActionItem, 'result'>): string | undefined {
  return action.result.match(/→\s*(\S+)/)?.[1];
}

/** The one place that decides how a step is named in exports: AI rewrite when present, recorded label otherwise. */
export function stepTitle(action: Pick<ActionItem, 'label' | 'aiLabel'>): string {
  return action.aiLabel || action.label;
}

/** Test name: the AI/edited title when present, otherwise derived from the environment label. */
export function testTitle(session: Pick<RecordingSession, 'targetLabel' | 'aiSummary'>): string {
  return session.aiSummary?.title || `${session.targetLabel} journey`;
}

function scrubExportText(value: string): string {
  const redacted = redactSensitiveText(value);
  return looksLikeCredentialLiteral(redacted) ? '[redacted-credential]' : redacted;
}

function sanitizeExportAction(action: ActionItem): ActionItem {
  const maskedInput =
    action.inputValue === undefined
      ? undefined
      : action.dataRef
        ? action.inputValue
        : scrubExportText(redactTypedValue({ label: action.label, elementType: action.elementType }, action.inputValue));
  const rawInput = action.inputValue?.trim();
  const redactLabel = (text: string) =>
    scrubExportText(
      rawInput && !action.dataRef && maskedInput !== rawInput ? text.split(rawInput).join(maskedInput ?? '[redacted]') : text,
    );
  return {
    ...action,
    label: redactLabel(action.label),
    ...(action.aiLabel !== undefined ? { aiLabel: redactLabel(action.aiLabel) } : {}),
    result: redactLabel(action.result),
    ...(maskedInput !== undefined ? { inputValue: maskedInput } : {}),
  };
}

function sanitizeExportCheckpoint(cp: CheckpointItem): CheckpointItem {
  return {
    ...cp,
    expectedValue: scrubExportText(cp.expectedValue),
    actualValue: scrubExportText(cp.actualValue),
  };
}

export function buildSessionJson(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const payload: ExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    session: {
      ...session,
      entryRoute: scrubExportText(session.entryRoute),
      ...(session.pages ? { pages: session.pages.map(scrubExportText) } : {}),
    },
    actions: actions.map(sanitizeExportAction),
    checkpoints: checkpoints.map(sanitizeExportCheckpoint),
  };
  return JSON.stringify(payload, null, 2);
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSessionCsv(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const header = [
    'recordType',
    'stepOrIndex',
    'pageName',
    'frameLabel',
    'testStep',
    'kind',
    'elementType',
    'inputValue',
    'selector',
    'timestampIso',
    'durationMs',
    'resultOrStatus',
    'origin',
    'entryRoute',
  ].join(',');

  const safeEntryRoute = scrubExportText(session.entryRoute);
  const actionRows = actions.map(sanitizeExportAction).map((action) =>
    [
      'action',
      action.step,
      action.pageName ?? '',
      action.frameLabel ?? '',
      stepTitle(action),
      action.kind,
      action.elementType ?? '',
      action.inputValue ?? '',
      action.frameSelector
        ? `${action.frameSelector} >> ${action.selector}`
        : action.selector,
      new Date(action.timestamp).toISOString(),
      action.durationMs,
      action.result,
      session.origin,
      safeEntryRoute,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  const checkpointRows = checkpoints.map(sanitizeExportCheckpoint).map((cp, index) =>
    [
      'checkpoint',
      index + 1,
      cp.pageName ?? '',
      '',
      `Verify ${cp.kind}: ${cp.expectedValue}`,
      cp.kind,
      'checkpoint',
      cp.expectedValue,
      cp.selector,
      new Date(cp.createdAt).toISOString(),
      0,
      `${cp.status} (${cp.actualValue})`,
      session.origin,
      safeEntryRoute,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...actionRows, ...checkpointRows].join('\n');
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function buildTestStepsMarkdown(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const ai = session.aiSummary;
  const lines: string[] = [
    ai ? `# Test Case: ${escapeMarkdownCell(ai.title)}` : `# Test Case: ${session.targetLabel} (${session.origin})`,
    '',
    ...(ai ? [`> ${escapeMarkdownCell(ai.summary)}`, '', ...(ai.tags.length ? [`**Tags:** ${ai.tags.map((t) => `\`${t}\``).join(' ')}`, ''] : [])] : []),
    `- **Environment:** ${session.targetLabel}`,
    `- **Origin:** \`${session.origin}\``,
    `- **Entry Route:** \`${session.entryRoute}\``,
    '',
    '## Test Steps',
    '| Step | Page | Test Step | Element Type | Selector | Expected Result |',
    '| --- | --- | --- | --- | --- | --- |',
  ];

  for (const action of actions) {
    const fullSelector = action.frameSelector
      ? `${action.frameSelector} >> ${action.selector}`
      : action.selector;
    const warning = locatorWarnings(action).join(' ');
    const title = stepTitle(action);
    const label = warning ? `⚠ ${title} (${warning})` : title;
    lines.push(
      `| ${action.step} | ${escapeMarkdownCell(action.pageName || '—')} | ${escapeMarkdownCell(label)} | ${escapeMarkdownCell(action.elementType || action.kind)} | \`${escapeMarkdownCell(fullSelector)}\` | ${escapeMarkdownCell(action.result)} |`
    );
  }

  const externalGaps = (session.gaps ?? []).filter((gap) => gap.externalOrigin);
  if (externalGaps.length > 0) {
    lines.push('');
    lines.push('## Warnings');
    for (const gap of externalGaps) lines.push(`- ${gap.followed ? 'ℹ' : '⚠'} ${escapeMarkdownCell(gap.reason)}`);
  }

  if (session.testData?.length) {
    lines.push('');
    lines.push('## Test Data');
    lines.push('| Variable | Environment variable | Field | Value |');
    lines.push('| --- | --- | --- | --- |');
    for (const v of session.testData) {
      const value = v.secret ? '_secret: set the environment variable_' : v.defaultValue ? `\`${escapeMarkdownCell(v.defaultValue)}\`` : '_not shared: set the environment variable_';
      lines.push(`| \`${v.name}\` | \`${v.envName}\` | ${escapeMarkdownCell(v.fieldLabel || v.kind)} | ${value} |`);
    }
  }

  if (checkpoints.length > 0) {
    lines.push('');
    lines.push('## Verification Checkpoints');
    lines.push('| # | Page | Check | Target | Expected | Result |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    checkpoints.forEach((cp, index) => {
      lines.push(
        `| ${index + 1} | ${escapeMarkdownCell(cp.pageName || '—')} | ${cp.kind}${cp.kind === 'hidden' ? (cp.requireExists === false ? ' (⚠ passes if element is removed)' : ' (element must exist)') : ''} | \`${escapeMarkdownCell(cp.selector)}\` | ${escapeMarkdownCell(cp.expectedValue)} | ${cp.status.toUpperCase()} (${escapeMarkdownCell(cp.actualValue)}) |`
      );
    });
  }

  return lines.join('\n');
}

/** A variable with no value in the spec (a secret, or one removed on sharing): the run has to supply it. */
const mustBeSupplied = (v: Pick<TestVariable, 'secret' | 'defaultValue'>): boolean => v.secret || !v.defaultValue;

/** Fails the step with what to set, instead of typing an empty or placeholder value. */
const REQUIRED_DATA_HELPER = [
  'const requiredData = (name: string, field: string): string => {',
  '  const value = process.env[name];',
  "  if (!value) throw new Error(`Missing test data for \"${field}\": set the ${name} environment variable, or give the value in a data row.`);",
  '  return value;',
  '};',
];

/** `const TEST_DATA`: personal data keeps a recorded default; the rest must come from the environment when used. */
function testDataLines(session: Pick<RecordingSession, 'testData'>, data?: DynamicData): string[] {
  const variables = session.testData ?? [];
  if (variables.length === 0) return [];
  const recorded = (v: TestVariable) => {
    if (data?.uniqueVariables.has(v.name)) {
      data.used.unique = true;
      return `unique(${JSON.stringify(v.defaultValue)})`;
    }
    return JSON.stringify(v.defaultValue);
  };
  return [
    '// Test data. Override any value with its environment variable; secrets are never stored in this file.',
    'const TEST_DATA = {',
    // A getter, so a value is asked for only by a step that uses it (a data row may give it instead).
    ...variables.map((v) =>
      mustBeSupplied(v)
        ? `  get ${v.name}() { return requiredData(${JSON.stringify(v.envName)}, ${JSON.stringify(v.fieldLabel || v.kind)}); },`
        : `  ${v.name}: process.env.${v.envName} ?? ${recorded(v)},`
    ),
    '};',
    '',
  ];
}

function toPlaywrightLocator(selector: string, frameSelector?: string): string {
  const root = frameSelector
    ? `page.frameLocator(${JSON.stringify(frameSelector)})`
    : 'page';
  const testIdMatch = selector.match(/^\[data-testid="([^"]+)"\]$/);
  if (testIdMatch?.[1]) {
    return `${root}.getByTestId(${JSON.stringify(testIdMatch[1])})`;
  }
  const roleMatch = selector.match(/^role=([a-z]+)\[name="([\s\S]+)"\]$/i);
  if (roleMatch?.[1] && roleMatch[2]) {
    return `${root}.getByRole(${JSON.stringify(roleMatch[1])}, { name: ${JSON.stringify(roleMatch[2])}, exact: true })`;
  }
  return `${root}.locator(${JSON.stringify(selector)})`;
}

/** Off-app origins seen while recording: the test may be incomplete and the user must know. */
function gapWarningLines(session: RecordingSession, indent: string): string[] {
  const external = (session.gaps ?? []).filter((gap) => gap.externalOrigin);
  if (external.length === 0) return [];
  return [
    ...external.map((gap) => `${indent}// ${gap.followed ? 'NOTE' : 'WARNING'}: ${gap.reason.replace(/\s+/g, ' ')}`),
    '',
  ];
}

function locatorWarnings(action: Pick<ActionItem, 'locator' | 'kind' | 'externalOrigin' | 'externalEmbedded'>): string[] {
  const warnings: string[] = [];
  if (action.externalOrigin) {
    warnings.push(
      action.externalEmbedded
        ? `External origin: loads ${action.externalOrigin} in an embedded frame, outside the app under test. The result depends on a third-party page.`
        : `External origin: opens ${action.externalOrigin}, outside the app under test. The replay leaves your app and the result depends on a third-party site.`
    );
  }
  if (!action.locator || action.kind === 'navigation') return warnings;
  const review = renderLocator(action.locator).review;
  if (review) warnings.push(review);
  const selected = action.locator.candidates.find((c) => c.id === action.locator?.selectedId);
  if (selected?.fragile) {
    warnings.push(/^DOM position/.test(selected.reason) || !selected.reason ? 'Positional CSS locator may break when the layout changes.' : `${selected.reason}.`);
  }
  return warnings;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function checkpointLines(cp: CheckpointItem, indent: string, data?: DynamicData): string[] {
  const lines: string[] = [];
  if (cp.status === 'fail') {
    lines.push(`${indent}// NOTE: this checkpoint FAILED when recorded (${cp.actualValue.replace(/\s+/g, ' ')}).`);
  }
  if (cp.kind === 'pdf') {
    if (cp.pdf && validatePdfSpec(cp.pdf).length === 0) lines.push(...pdfCheckLines(cp.pdf, indent));
    else lines.push(`${indent}throw new Error('Unsupported check: this PDF check has no valid details, so it cannot run.');`);
    return lines;
  }
  if (cp.kind === 'url_matches') {
    if (holdsData(cp.expectedValue, data)) {
      lines.push(`${indent}await expect(page).toHaveURL((url) => decodeURIComponent(url.href.replace(/\\+/g, ' ')).includes(\`${comparedText(cp.expectedValue, data)}\`));`);
      return lines;
    }
    // The recorded value is a literal path/query, so escape it before building a RegExp.
    lines.push(`${indent}await expect(page).toHaveURL(new RegExp(${JSON.stringify(escapeRegExp(cp.expectedValue))}));`);
    return lines;
  }
  const resolved = cp.locator ? renderLocator(cp.locator) : null;
  // A table that is found by its columns is searched for in the whole page (of the frame it was in), not at a path,
  // so the warning about the path being a position does not apply.
  const byColumns = cp.kind === 'table' && cp.table?.locate === 'columns' && cp.locator;
  for (const warning of byColumns ? [] : locatorWarnings({ locator: cp.locator, kind: 'checkpoint' })) {
    lines.push(`${indent}// WARNING: ${warning.replace(/\s+/g, ' ')}`);
  }
  const loc = fillData(byColumns ? renderBodyLocator(cp.locator!) : resolved?.expression ?? toPlaywrightLocator(cp.selector, cp.frameSelector), data);
  if (cp.kind === 'text_equals') {
    // Matches the live check: exact text, or contains when the sample was truncated at 120 chars.
    const method = cp.expectedValue.length >= 120 ? 'toContainText' : 'toHaveText';
    lines.push(`${indent}await expect(${loc}).${method}(${valueExpression(cp.expectedValue, data)});`);
  } else if (cp.kind === 'text_contains') {
    lines.push(`${indent}await expect(${loc}).toContainText(${valueExpression(cp.expectedValue, data)});`);
  } else if (cp.kind === 'visible') {
    lines.push(`${indent}await expect(${loc}).toBeVisible();`);
  } else if (cp.kind === 'hidden') {
    if (cp.requireExists !== false) {
      // toBeHidden() alone passes for a missing element; prove it exists first so a stale locator fails.
      lines.push(`${indent}await expect(${loc}, "Hidden check: element must exist in the page").not.toHaveCount(0);`);
    } else {
      lines.push(`${indent}// WARNING: also passes when the element is removed from the page; a wrong locator would stay green.`);
    }
    lines.push(`${indent}await expect(${loc}).toBeHidden();`);
  } else if (cp.kind === 'count') {
    lines.push(`${indent}await expect(${loc}).toHaveCount(${Number.parseInt(cp.expectedValue, 10) || 0});`);
  } else if (cp.kind === 'enabled') {
    lines.push(`${indent}await expect(${loc}).toBeEnabled();`);
  } else if (cp.kind === 'table') {
    if (cp.table && validateTableSpec(cp.table).length === 0) lines.push(...tableCheckLines(cp.table, loc, indent));
    else lines.push(`${indent}throw new Error('Unsupported check: this table check has no valid details, so it cannot run.');`);
  } else {
    // An unknown kind must fail the run, never be skipped: a skipped check looks like a pass.
    lines.push(`${indent}throw new Error(${JSON.stringify(`Unsupported check: this spec has a checkpoint of kind "${String(cp.kind)}" that this version of Bhramastra cannot run.`)});`);
  }
  return lines;
}

const sameBranch = (a: ActionItem, b: ActionItem) => JSON.stringify(a.branch ?? []) === JSON.stringify(b.branch ?? []);

/** The step that ran just before this one on the same side of every If; conditions themselves do not count. */
function previousOnPath(steps: readonly ActionItem[], index: number): ActionItem | undefined {
  const own = new Map((steps[index]!.branch ?? []).map((b) => [b.flag, b.is]));
  for (let i = index - 1; i >= 0; i--) {
    const before = steps[i]!;
    if (!before.decides && (before.branch ?? []).every((b) => own.get(b.flag) === undefined || own.get(b.flag) === b.is)) return before;
  }
  return undefined;
}

/** A recorded double-click arrives as click + click(detail 2); replay it as one dblclick(). */
function collapseDoubleClicks(actions: ActionItem[]): ActionItem[] {
  const out: ActionItem[] = [];
  for (const action of actions) {
    const prev = out[out.length - 1];
    if (
      /^Double-click\b/.test(action.label) &&
      prev &&
      prev.kind === 'click' &&
      prev.selector === action.selector &&
      sameBranch(prev, action) &&
      action.timestamp - prev.timestamp < 1000
    ) {
      out.pop();
    }
    out.push(action);
  }
  return out;
}

/** A route whose query carries values made fresh on every run (an OAuth code, a payment id, a redacted secret). */
function hasVolatileParams(route: string): boolean {
  const query = route.split('?')[1];
  if (!query) return false;
  return [...new URLSearchParams(query)].some(([key, value]) => VOLATILE_RETURN_PARAM.test(key) || value === 'REDACTED');
}

/** waitForURL predicate: the exact path and query, or the path alone when the query holds per-run values. */
/** `origin` is a JavaScript expression for the origin the address must be on; left out, only the path is checked. */
const DATA_REF = /TEST_DATA\.\w+/g;

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Text as the inside of a template literal, with each variable it names filled in by `value`. */
function filled(text: string, data: DynamicData | undefined, value: (expr: string) => string): string {
  return inTemplate(text).replace(DATA_REF, (ref) => {
    const expr = data?.captured?.get(ref);
    return expr ? value(expr) : ref;
  });
}

/** A route to visit: the value is encoded as an address needs it. */
const routeText = (route: string, data?: DynamicData) => filled(route, data, (expr) => `\${encodeURIComponent(${expr})}`);
/** An address to compare with, decoded: how a browser encodes a value depends on where it sits. */
const comparedText = (route: string, data?: DynamicData) => filled(decoded(route.replace(/\+/g, ' ')), data, (expr) => `\${${expr}}`);

const holdsData = (text: string, data?: DynamicData) => (text.match(DATA_REF) ?? []).some((ref) => data?.captured?.has(ref));

/** A locator expression whose strings name a variable (a link with the person's name) reads this run's value. */
function fillData(code: string, data?: DynamicData): string {
  return code.replace(/"(?:[^"\\\n]|\\.)*"/g, (literal) => {
    if (!holdsData(literal, data)) return literal;
    return `\`${filled(JSON.parse(literal) as string, data, (expr) => `\${${expr}}`)}\``;
  });
}

function urlMatcher(route: string, origin?: string, data?: DynamicData): string {
  const onOrigin = origin ? `url.origin === ${origin} && ` : '';
  const path = route.split('?')[0] || '/';
  const exact = !hasVolatileParams(route);
  if (holdsData(exact ? route : path, data)) {
    const actual = exact ? "decodeURIComponent(url.pathname + url.search.replace(/\\+/g, ' '))" : 'decodeURIComponent(url.pathname)';
    return `(url) => ${onOrigin}${actual} === \`${comparedText(exact ? route : path, data)}\``;
  }
  if (exact) return `(url) => ${onOrigin}url.pathname + url.search === ${JSON.stringify(route)}`;
  return `(url) => ${onOrigin}url.pathname === ${JSON.stringify(path)}`;
}

/** A step recorded on a sign-in or payment provider's page, as opposed to the app or an ordinary other site. */
export const isProviderPage = (a: Pick<ActionItem, 'pageOrigin' | 'pageFlow'> | undefined): boolean => !!a?.pageOrigin && a.pageFlow !== 'site';

/** The origin of the ordinary other site a step ran on; undefined for the app and for provider pages. */
export const siteOriginOf = (a: Pick<ActionItem, 'pageOrigin' | 'pageFlow'> | undefined): string | undefined => (a?.pageFlow === 'site' ? a.pageOrigin : undefined);

/**
 * Text for a `//` comment in a generated spec. Any run of whitespace becomes one space: that covers U+2028 and U+2029,
 * which JavaScript treats as line ends, so a value from a shared recording cannot end the comment and start code.
 */
export const commentText = (value: string): string => value.replace(/\*\//g, '').replace(/\s+/g, ' ').trim();

/** `value` when it is exactly an http(s) origin, else null. It ends up in a generated spec, so nothing else passes. */
export function safeOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    // Letters, digits, dots, dashes, a port or an IPv6 address: nothing a script could be built from.
    return /^https?:$/.test(url.protocol) && url.origin === value && /^https?:\/\/[A-Za-z0-9.:[\]-]+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export interface SignInBlock {
  /** Spec variable: true when the run had to sign in. */
  flag: string;
  leaderId: string;
  /** The provider's origin. */
  origin: string;
}

/**
 * Runs of steps that sign in through a provider (Google, Microsoft, Okta, Auth0...): the step that goes there (a
 * click or the redirect) and the steps recorded on the provider's pages. A run that starts signed in skips them.
 */
export function signInBlocks(steps: readonly ActionItem[]): Map<string, SignInBlock> {
  const out = new Map<string, SignInBlock>();
  // A step on a sign-in page: marked so while recording, or (older recordings) a known provider's origin.
  const onSignInPage = (a: ActionItem | undefined) => !!a?.pageOrigin && (a.pageFlow ? a.pageFlow === 'sign-in' : flowKindOf(`${a.pageOrigin}/`) === 'sign-in');
  let current: SignInBlock | null = null;
  for (const [i, action] of steps.entries()) {
    if (current && onSignInPage(action)) {
      out.set(action.id, current);
      continue;
    }
    // The redirect back to the app closes the block: a run that skipped the sign-in has nothing to wait for.
    if (current && action.kind === 'navigation' && !action.externalOrigin && !action.pageOrigin) {
      out.set(action.id, current);
      current = null;
      continue;
    }
    current = null;
    if (action.kind === 'checkpoint') continue;
    const next = steps[i + 1];
    // The step that goes to the provider (a click or the redirect), or the first step already on its page.
    const leadsThere = !!action.externalOrigin && onSignInPage(next) && next!.pageOrigin === action.externalOrigin;
    const knownProvider = !!action.externalOrigin && !action.pageOrigin && flowKindOf(`${action.externalOrigin}/`) === 'sign-in';
    if (leadsThere || knownProvider) current = { flag: `signIn${action.step}`, leaderId: action.id, origin: action.externalOrigin! };
    else if (onSignInPage(action)) current = { flag: `signIn${action.step}`, leaderId: action.id, origin: action.pageOrigin! };
    if (current) out.set(action.id, current);
  }
  return out;
}

/** A provider that refuses automated browsers says so on the page; the run fails with what to do instead of a timeout. */
const signInHelperLines = (): string[] => [
  '// Google, Microsoft and others may refuse sign-in from an automated browser (captcha, "this browser may not be secure").',
  '// Then the run fails with what to do. Best: start signed in (Bhramastra uses your Chrome login; in CI set AUTH_STATE_PATH).',
  "const BLOCKED_SIGN_IN = /couldn.t sign you in|browser or app may not be secure|unusual traffic|are you a robot|not a robot|verify (it.s|that it.s) you|suspicious activity|automated (queries|requests)|too many (requests|attempts)|captcha/i;",
  'const assertSignInNotBlocked = async (p: Page) => {',
  "  const text = await p.locator('body').innerText({ timeout: 3000 }).catch(() => '');",
  `  const challenge = await p.locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"], iframe[title*="challenge" i]').count().catch(() => 0);`,
  '  if (BLOCKED_SIGN_IN.test(text) || challenge > 0) {',
  '    throw new Error(`LOGIN_BLOCKED: ${new URL(p.url()).host} refused an automated sign-in (captcha or a security check). Sign in to the app in Chrome and run again: Bhramastra reuses that login. In CI, set AUTH_STATE_PATH to a saved login or use a test identity provider.`);',
  '  }',
  '};',
  '',
];

/** A navigation shortly after a click/keypress was caused by it: wait for it, don't reload. */
function isCausedByPreviousStep(prev: ActionItem | undefined, nav: ActionItem, windowMs = 5000): boolean {
  return (
    !!prev &&
    (prev.kind === 'click' || prev.kind === 'input') &&
    nav.timestamp - prev.timestamp >= 0 &&
    nav.timestamp - prev.timestamp < windowMs
  );
}

/**
 * A navigation that another navigation follows within 3 s, with no user step between, is a redirect hop
 * (for example t.co): replay never sees it. Only where it ran on another site or the pair crosses origins,
 * so a recording on one origin exports as before.
 */
function isRedirectHop(action: ActionItem, next: ActionItem | undefined): boolean {
  if (!next || next.kind !== 'navigation') return false;
  if (historyNavigationOfLabel(action.label) || historyNavigationOfLabel(next.label)) return false;
  const gap = next.timestamp - action.timestamp;
  if (gap < 0 || gap >= 3000) return false;
  return action.pageFlow === 'site' || siteOriginOf(action) !== siteOriginOf(next);
}

/** Dev servers on loopback, private networks or .local/.localhost almost never serve https. */
function isLocalHost(host: string): boolean {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name.endsWith('.local') ||
    name === '0.0.0.0' ||
    name === '[::1]' ||
    /^127\./.test(name) ||
    /^10\./.test(name) ||
    /^192\.168\./.test(name) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(name)
  );
}

function resolveBaseOrigin(session: RecordingSession): string {
  if (session.baseUrl) return session.baseUrl;
  if (session.origin.startsWith('http')) return session.origin;
  return `${isLocalHost(session.origin) ? 'http' : 'https'}://${session.origin}`;
}

/** Playwright `{ tag: [...] }` details argument (empty when there are no tags). Run with `--grep @tag`. */
function testTagOption(session: Pick<RecordingSession, 'aiSummary'>): string {
  const tags = session.aiSummary?.tags ?? [];
  return tags.length ? `{ tag: ${JSON.stringify(tags.map((t) => `@${t}`))} }, ` : '';
}

/** Text placed inside a generated template literal: a recorded route must never close it or start `${`. */
function inTemplate(text: string): string {
  return text.replace(/[`\\]/g, '\\$&').replace(/\$\{/g, '\\${');
}

export interface SpecOptions {
  /**
   * Regression run. Adds a safety net that fails the test on an uncaught page error, a 5xx from the
   * app's own requests or a console error; answers dialogs; checks the URL after each navigation;
   * and records how many steps have a real assertion. Plain exports are unchanged.
   */
  regression?: boolean;
  /** Test name; defaults to the session's. */
  title?: string;
  /** What the reviewer expects after a step, by step number. Shown in a regression report next to the result. */
  stepExpected?: Record<number, string>;
  /**
   * Data-driven: the test runs once per row of a CSV or JSON file (DATA_FILE, or `file` when given). Columns
   * are field names; an empty or missing cell keeps the recorded value. Without a file it runs once, as
   * recorded. Not for companion runs, which expect one test per spec.
   */
  dataDriven?: { file?: string };
  /**
   * The action and navigation timeouts the run's config sets, put back after a step that was given longer.
   * Regression runs default to {@link RUN_TIMEOUTS}; a plain export without this has no limit of its own.
   */
  runTimeouts?: { action: number; navigation: number };
}

/** The expression for a typed value: exact when a data row gave it, else with relative dates and unique values worked out. */
function typedExpression(action: Pick<ActionItem, 'inputValue' | 'exactValue'>, data: DynamicData | undefined): string {
  const value = action.inputValue ?? '';
  return action.exactValue ? JSON.stringify(value) : valueExpression(value, data);
}

/** A typed value a data file can replace: its column name and the recorded value. */
export interface DataColumn {
  actionId: string;
  column: string;
  /** Recorded value; empty for secrets and for values the spec makes up itself (relative dates, unique sign-up data). */
  recorded: string;
}

/**
 * The data-file columns of a recording, one per typed value, named after the field. Values the app generates
 * (read from the page) and uploads are not columns.
 */
export function dataColumns(
  session: Pick<RecordingSession, 'testData' | 'entryRoute' | 'startedAt'>,
  actions: ActionItem[]
): DataColumn[] {
  const steps = collapseDoubleClicks(actions);
  const captured = new Set([...findCaptures(steps).values()].flat().map((c) => c.value));
  const signup = signupValues(session, steps, navigationRoute);
  const probe: DynamicData = { recordedAt: session.startedAt || steps[0]?.timestamp || 0, unique: signup.inline, uniqueVariables: signup.variables, used: { date: false, unique: false } };
  const used = new Set<string>();
  const out: DataColumn[] = [];
  for (const action of steps) {
    if (action.kind !== 'input' || !action.inputValue || ['file', 'checkbox'].includes(action.elementType ?? '') || captured.has(action.inputValue.trim())) continue;
    const variable = action.dataRef ? session.testData?.find((v) => v.name === action.dataRef) : undefined;
    const base = (variable?.fieldLabel || fieldNameOf(action.label) || `Value ${out.length + 1}`).replace(/[\r\n,"]+/g, ' ').trim().slice(0, 40) || `Value ${out.length + 1}`;
    let column = base;
    for (let n = 2; used.has(column); n += 1) column = `${base} (${n})`;
    used.add(column);
    const dynamic = !variable && removedInput(action)
      ? true
      : variable
      ? variable.secret || signup.variables.has(variable.name)
      : typedExpression(action, probe) !== JSON.stringify(action.inputValue);
    out.push({ actionId: action.id, column, recorded: dynamic ? '' : variable ? variable.defaultValue : action.inputValue });
  }
  return out;
}

/** The data file a CI project ships with each spec: the columns and one row with the recorded values. */
export function dataTemplateCsv(columns: readonly DataColumn[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return `${columns.map((c) => cell(c.column)).join(',')}\n${columns.map((c) => cell(c.recorded)).join(',')}\n`;
}


/**
 * The data-file reader of a data-driven spec, for these column names. It reads a table the way the panel's paste does.
 * The text lives in the function so bundles that never export a spec (the ci-suites function) leave it out.
 */
export function dataRowLines(file: string | undefined, columns: readonly string[]): string[] {
  const loader = String.raw`// Data-driven: one run per row of DATA_FILE (.csv or .json). Columns are field names, matched ignoring case and
// extra spaces; an empty cell keeps the recorded value. Without a file the test runs once with the recorded values.
const columnKey = (header: string) => header.trim().replace(/\s+/g, ' ').toLowerCase();
const csvRows = (text: string): string[][] => {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      rows.push([...row, cell]); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
};
const loadRows = (file: string | undefined, columns: readonly string[]): Record<string, string>[] => {
  if (!file || !existsSync(file)) return [{}];
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const byKey = new Map(columns.map((c) => [columnKey(c), c]));
  const unknown = new Set<string>();
  const checkHeader = (names: readonly string[]) => {
    const seen = new Set<string>();
    for (const raw of names) {
      const key = columnKey(raw);
      if (!key) continue;
      const column = byKey.get(key);
      if (column) {
        if (seen.has(column)) throw new Error(file + ': duplicate column ' + JSON.stringify(raw.trim()) + ' (matches ' + JSON.stringify(column) + ').');
        seen.add(column);
      } else if (!ROW_NAME.test(key)) unknown.add(raw.trim());
    }
    // A misspelt column would quietly replay the recorded value and pass, so it stops the run instead.
    if (unknown.size) throw new Error(file + ': no field is called ' + [...unknown].map((n) => JSON.stringify(n)).join(', ') + '. Columns: ' + columns.join(', ') + '.');
  };
  let records: Record<string, unknown>[];
  if (/\.json$/i.test(file)) {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error(file + ' must hold a JSON list of rows, one object per row.');
    records = parsed.map((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(file + ': row ' + (i + 1) + ' must be a JSON object.');
      const record = r as Record<string, unknown>;
      checkHeader(Object.keys(record));
      return record;
    });
  } else {
    const [header, ...body] = csvRows(text);
    if (!header) return [{}];
    checkHeader(header);
    records = body.map((cells, r) => {
      if (cells.length > header.length) throw new Error(file + ': row ' + (r + 1) + ' has ' + cells.length + ' cells, but the header has ' + header.length + '.');
      return Object.fromEntries(header.map((name, i) => [name, cells[i] ?? '']));
    });
  }
  const rows = records.map((record) => {
    const row: Record<string, string> = {};
    for (const [name, value] of Object.entries(record)) {
      const column = byKey.get(columnKey(name));
      if (column && value !== null && value !== undefined && value !== '') row[column] = String(value);
    }
    return row;
  });
  return rows.length ? rows : [{}];
};`;
  return [
    `const ROW_NAME = /${ROW_NAME_HEADER.source}/;`,
    ...loader.split('\n'),
    `const DATA_ROWS = loadRows(process.env.DATA_FILE${file ? ` ?? ${JSON.stringify(file)}` : ''}, ${JSON.stringify(columns)});`,
    'const pick = (row: Record<string, string>, column: string, recorded: string) => row[column] ?? recorded;',
    '',
  ];
}

/** "Skip", "Not now", "Maybe later": dismissing an interstitial (tour, survey, offer, app-install prompt) that some runs never show. */
const INTERSTITIAL_DISMISS = /^Click on "(skip|skip for now|skip tour|later|maybe later|not now|no,? thanks|no thank you|remind me later|ask me later)"/i;

/** Done when its element shows up, skipped when not: marked by the reviewer, or a click that dismisses an interstitial. */
export function isOptionalStep(action: Pick<ActionItem, 'optional' | 'kind' | 'label'>): boolean {
  return action.optional === true || (action.kind === 'click' && INTERSTITIAL_DISMISS.test(action.label));
}

/**
 * Replay in the window size, language and time zone of the recording: a narrower window hides menus behind a
 * hamburger, and the locale decides "1,00,000" vs "100,000" and date formats. Each can be overridden.
 */
function browserContextLines(session: Pick<RecordingSession, 'browserContext'>): string[] {
  const ctx = session.browserContext;
  if (!ctx) return [];
  const width = ctx.viewport && Number.isInteger(ctx.viewport.width) && ctx.viewport.width >= 200 && ctx.viewport.width <= 7680 ? ctx.viewport.width : undefined;
  const height = ctx.viewport && Number.isInteger(ctx.viewport.height) && ctx.viewport.height >= 200 && ctx.viewport.height <= 4320 ? ctx.viewport.height : undefined;
  const locale = ctx.locale && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(ctx.locale) ? ctx.locale : undefined;
  const timezoneId = ctx.timezoneId && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(ctx.timezoneId) ? ctx.timezoneId : undefined;
  const parts = [
    ...(width && height ? [`viewport: { width: Number(process.env.VIEWPORT_WIDTH ?? ${width}), height: Number(process.env.VIEWPORT_HEIGHT ?? ${height}) }`] : []),
    ...(locale ? [`locale: process.env.LOCALE ?? ${JSON.stringify(locale)}`] : []),
    ...(timezoneId ? [`timezoneId: process.env.TIMEZONE ?? ${JSON.stringify(timezoneId)}`] : []),
  ];
  if (parts.length === 0) return [];
  const what = [width && height ? `a ${width}x${height} window` : '', locale ?? '', timezoneId ?? ''].filter(Boolean).join(', ');
  return [
    `// Recorded in ${what}. Layout and number/date formats depend on these; override with VIEWPORT_WIDTH, VIEWPORT_HEIGHT, LOCALE, TIMEZONE.`,
    `test.use({ ${parts.join(', ')} });`,
    '',
  ];
}

/** Browser permissions a recording used, granted up front so no prompt blocks the replay. */
function permissionLines(actions: ActionItem[]): string[] {
  const perms = [...new Set(actions.flatMap((a) => a.permissions ?? []))].filter((p) => ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read'].includes(p)).sort();
  if (perms.length === 0) return [];
  const playwrightNames = perms.flatMap((p) => (p === 'clipboard-read' ? ['clipboard-read', 'clipboard-write'] : [p]));
  return [
    `// The app asked for these browser permissions while recording. They are granted so no prompt blocks the run.`,
    ...(perms.includes('geolocation') ? ['// Location: set GEOLOCATION="<latitude>,<longitude>" to replay from a specific place.', `const [GEO_LAT, GEO_LNG] = (process.env.GEOLOCATION ?? '0,0').split(',').map(Number);`] : []),
    `test.use({ permissions: ${JSON.stringify(playwrightNames)}${perms.includes('geolocation') ? ', geolocation: { latitude: GEO_LAT || 0, longitude: GEO_LNG || 0 }' : ''} });`,
    '',
  ];
}

/**
 * One dialog handler for the whole test. A step that opened a native dialog while recording queues the answer it
 * got (OK, Cancel, the typed prompt text); any other dialog is accepted and noted. Without it Playwright would
 * dismiss every dialog, so a recorded "OK" on confirm() would replay as Cancel.
 */
const dialogHandlerLines = (regression: boolean): string[] => [
  `  // Native dialogs are answered the way they were answered while recording; any other dialog is accepted.`,
  `  const dialogPlan: { accept: boolean; promptText?: string }[] = [];`,
  `  const onDialog = (d: Dialog) => {`,
  `    const planned = dialogPlan.shift();`,
  `    test.info().annotations.push({ type: 'dialog', description: \`\${d.type()}: \${d.message()}\`.slice(0, 300) });`,
  `    void (planned && !planned.accept ? d.dismiss() : d.accept(planned?.promptText)).catch(() => {});`,
  `  };`,
  ...(regression ? [] : [`  page.on('dialog', onDialog);`, `  page.context().on('page', (p) => p.on('dialog', onDialog));`]),
  '',
];

/** Before a step: queue the recorded dialog answers. Returns the lines to put after it, which check they appeared. */
function dialogStepLines(action: ActionItem, indent: string, promptInputs: { next: () => string }): { before: string[]; after: string[] } {
  const dialogs = (action.dialogs ?? []).filter((d) => d && ['alert', 'confirm', 'prompt'].includes(d.type)).slice(0, 5);
  if (dialogs.length === 0) return { before: [], after: [] };
  const before = dialogs.map((d) => {
    if (!d.accepted) return `${indent}dialogPlan.push({ accept: false });`;
    if (d.type !== 'prompt') return `${indent}dialogPlan.push({ accept: true });`;
    if (d.promptSecret) return `${indent}dialogPlan.push({ accept: true, promptText: process.env.${promptInputs.next()} ?? '' });`;
    return `${indent}dialogPlan.push({ accept: true, promptText: ${JSON.stringify(d.promptText ?? '')} });`;
  });
  const what = dialogs.map((d) => `${d.type} "${redactSensitiveText(d.message).replace(/\s+/g, ' ').slice(0, 80)}"`).join(', ');
  return {
    before: [`${indent}// This step opened ${dialogs.length === 1 ? 'a native dialog' : 'native dialogs'} while recording: ${what.replace(/\*\//g, '* /')}`, ...before],
    after: [`${indent}await expect.poll(() => dialogPlan.length, { message: ${JSON.stringify(`Expected the recorded dialog to appear: ${what}`)}, timeout: 10000 }).toBe(0);`],
  };
}

/** Cookie and consent banner vendors and naming that only such banners use. */
const CONSENT_HINT = /cookie|consent|gdpr|onetrust|cookiebot|didomi|truste|usercentrics|\bcmp\b|\bcc-(allow|dismiss|btn)\b/i;
const CONSENT_ACCEPT = /accept|allow|agree|got it|okay|\bok\b|i understand|continue/i;

/**
 * A click on a cookie or consent banner. Whether the banner shows depends on cookies left by earlier runs,
 * so such a step must never be required: the banner is dismissed whenever it appears instead.
 */
export function isConsentStep(action: Pick<ActionItem, 'kind' | 'label' | 'selector' | 'locator'>): boolean {
  if (action.kind !== 'click') return false;
  const where = [action.selector, ...(action.locator?.candidates ?? []).flatMap((c) => c.steps.map((st) => ('value' in st ? st.value : st.name)))].join(' ');
  return CONSENT_ACCEPT.test(action.label) && (CONSENT_HINT.test(action.label) || CONSENT_HINT.test(where));
}

/**
 * Cookie and consent banners cover the page and intercept clicks, and appear only on some runs. Playwright
 * dismisses them whenever one is visible before an action. Only buttons inside an element named for cookies
 * or consent (or a known vendor's accept button) are clicked, never an app button that merely says "Accept".
 */
const consentHandlerLines = (): string[] => [
  `  // Cookie or consent banners appear on some runs only: accept one whenever it shows. Set KEEP_BANNERS=1 to turn this off.`,
  `  const dismissBanners = async (p: typeof page) => {`,
  `    if (process.env.KEEP_BANNERS === '1') return;`,
  `    const vendor = p.locator('#onetrust-accept-btn-handler, #CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, #CybotCookiebotDialogBodyButtonAccept, #didomi-notice-agree-button, #truste-consent-button, .cc-allow, .cc-dismiss, .fc-cta-consent');`,
  `    const named = p.locator('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="cookie" i], [aria-label*="consent" i]').getByRole('button', { name: ${CONSENT_ACCEPT.toString()} });`,
  `    await p.addLocatorHandler(vendor.or(named).first(), async (banner) => { await banner.click({ timeout: 5000 }).catch(() => {}); }, { noWaitAfter: true }).catch(() => {});`,
  `  };`,
  `  await dismissBanners(page);`,
  `  page.context().on('page', (p) => void dismissBanners(p));`,
  '',
];

/**
 * Choose a recorded option by its text. Spacing and case may differ; an option that is gone fails with the
 * options that are there, instead of a bare timeout.
 */
const selectRecordedLines = (): string[] => [
  '// A recorded dropdown option that is gone or renamed fails with the options that are there.',
  'const selectRecorded = async (select: Locator, label: string) => {',
  '  await select.waitFor();',
  "  const options = (await select.locator('option').allTextContents()).map((t) => t.replace(/\\s+/g, ' ').trim());",
  "  const wanted = label.replace(/\\s+/g, ' ').trim();",
  '  const match = options.find((o) => o === wanted) ?? options.find((o) => o.toLowerCase() === wanted.toLowerCase());',
  '  if (match === undefined) throw new Error(`Dropdown option "${label}" is not in the list. Options now: ${options.slice(0, 25).join(\' | \')}`);',
  '  await select.selectOption({ label: match });',
  '};',
  '',
];

/** Tiny valid files a stand-in upload sends for these types (1x1 images, a one-page PDF), as base64. */
const STAND_IN_FILES: Record<string, { mimeType: string; base64: string }> = {
  png: { mimeType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' },
  gif: { mimeType: 'image/gif', base64: 'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==' },
  webp: { mimeType: 'image/webp', base64: 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==' },
  jpg: { mimeType: 'image/jpeg', base64: '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/fyiiigD/9k=' },
  pdf: { mimeType: 'application/pdf', base64: 'JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCA3MiA3Ml0+PgplbmRvYmoKeHJlZgowIDQKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTQgMDAwMDAgbiAKMDAwMDAwMDEwNSAwMDAwMCBuIAp0cmFpbGVyCjw8L1NpemUgNC9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjE2OAolJUVPRgo=' },
};

/**
 * The files of an upload step: the paths in its runtime input when given, else a small stand-in file with each
 * recorded name, noted on the test. A stand-in is a valid image or PDF for those types, text for the rest. The
 * recording keeps only the names, never the files, and an upload of nothing must not pass as an upload. Names are
 * recorded joined by commas, so an input that takes one file gets one stand-in, named as recorded.
 */
const uploadFilesLines = (): string[] => [
  '// An upload uses the files named in its runtime input, else a stand-in with each recorded name, never nothing.',
  `const STAND_INS: Record<string, { mimeType: string; base64: string }> = ${JSON.stringify({ ...STAND_IN_FILES, jpeg: STAND_IN_FILES.jpg })};`,
  "const TEXT_TYPES: Record<string, string> = { csv: 'text/csv', json: 'application/json', xml: 'application/xml', html: 'text/html' };",
  'const uploadFiles = async (target: Locator, input: string, recorded: string[]) => {',
  "  const paths = (process.env[input] ?? '').split(',').map((p) => p.trim()).filter(Boolean);",
  '  if (paths.length > 0) return paths;',
  '  if (recorded.length === 0) throw new Error(`This step uploads a file and no name was recorded: set ${input} to its path`);',
  '  const multiple = await target.evaluate((el) => (el as HTMLInputElement).multiple).catch(() => true);',
  "  const names = multiple ? recorded : [recorded.join(', ')];",
  "  test.info().annotations.push({ type: 'upload', description: `Stand-in file with the recorded name: ${names.join(', ')}` });",
  '  return names.map((name) => {',
  "    const type = name.toLowerCase().split('.').pop() ?? '';",
  '    const file = STAND_INS[type];',
  "    if (file) return { name, mimeType: file.mimeType, buffer: Buffer.from(file.base64, 'base64') };",
  "    return { name, mimeType: TEXT_TYPES[type] ?? 'text/plain', buffer: Buffer.from(`Stand-in for ${name}, uploaded by a Bhramastra replay.\\n`) };",
  '  });',
  '};',
  '',
];

/** A click whose place inside the element matters (a canvas, a closed component). */
const clickAtLines = (): string[] => [
  "const clickAt = async (target: Locator, at: { x: number; y: number }, button: 'left' | 'right' = 'left') => {",
  '  const box = await target.boundingBox();',
  '  await target.click({ button, ...(box ? { position: { x: box.width * at.x, y: box.height * at.y } } : {}) });',
  '};',
  '',
];

/** A field inside a closed component: click it at its point, then type as a person would. */
const typeAtLines = (): string[] => [
  'const typeAt = async (target: Locator, at: { x: number; y: number }, value: string) => {',
  '  await clickAt(target, at);',
  "  await target.page().keyboard.press('ControlOrMeta+A');",
  '  await target.page().keyboard.insertText(value);',
  '};',
  '',
];

/** Virtualized and endless lists render a row only when it is scrolled near. */
const revealLines = (): string[] => [
  '// Scrolls a list a screen at a time until the element is rendered: the recorded direction first, then back.',
  "const revealByScrolling = async (list: Locator, target: Locator, direction: 'down' | 'up') => {",
  "  await target.waitFor({ state: 'attached', timeout: 3000 }).catch(() => {});",
  "  for (const by of direction === 'down' ? [1, -1] : [-1, 1]) {",
  '    for (let turn = 0; turn < 50 && (await target.count()) === 0; turn += 1) {',
  '      const moved = await list.evaluate(async (node, step) => {',
  '        const box = node === document.documentElement ? (document.scrollingElement ?? node) : node;',
  '        const before = box.scrollTop;',
  '        box.scrollTop += step * Math.max(box.clientHeight * 0.8, 100);',
  '        await new Promise((done) => setTimeout(done, 200));',
  '        return box.scrollTop !== before;',
  '      }, by);',
  '      if (!moved) break;',
  '    }',
  '  }',
  '};',
  '',
];

/** Where in the drop zone to release: the recorded point, or its middle for older recordings. */
function dropPoint(position: { x: number; y: number } | undefined): { x: number; y: number } {
  const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  return position && ok(position.x) && ok(position.y) ? { x: Math.round(position.x * 100) / 100, y: Math.round(position.y * 100) / 100 } : { x: 0.5, y: 0.5 };
}

/**
 * Drag and drop for both kinds of page. HTML5 drags (draggable=true) use dragTo(). Libraries that follow the
 * pointer (dnd-kit, react-beautiful-dnd, SortableJS, kanban boards) need what a hand does: press, move a few pixels
 * so the drag starts, travel in small steps so the library sees every position, then release where it was recorded.
 */
const dragAndDropLines = (): string[] => [
  '// Drag and drop: native (HTML5) drags use dragTo(); libraries that follow the mouse get a real press, move and release.',
  "const dragAndDrop = async (source: Locator, target: Locator, at: { x: number; y: number }, mode: 'html5' | 'mouse') => {",
  '  await source.scrollIntoViewIfNeeded();',
  '  const box = await target.boundingBox();',
  "  if (mode === 'html5') return source.dragTo(target, box ? { targetPosition: { x: box.width * at.x, y: box.height * at.y } } : {});",
  '  const mouse = source.page().mouse;',
  '  const from = await source.boundingBox();',
  "  if (!from || !box) throw new Error('Drag and drop: the dragged element or the drop zone is not visible');",
  '  const sx = from.x + from.width / 2;',
  '  const sy = from.y + from.height / 2;',
  '  await mouse.move(sx, sy);',
  '  await mouse.down();',
  '  // Most libraries start a drag only after the pointer has moved a few pixels.',
  '  await mouse.move(sx + 6, sy + 6, { steps: 4 });',
  '  await mouse.move(sx + 12, sy + 12, { steps: 4 });',
  '  // The zone can shift once the drag starts (placeholders, auto-scroll): aim at where it is now.',
  '  const to = (await target.boundingBox()) ?? box;',
  '  await mouse.move(to.x + to.width * at.x, to.y + to.height * at.y, { steps: 25 });',
  '  await mouse.move(to.x + to.width * at.x + 1, to.y + to.height * at.y + 1, { steps: 2 });',
  '  await mouse.up();',
  '};',
  '',
];

/**
 * Self-healing, regression specs only: a step's element is found by its recorded locator; when that matches nothing
 * (after the full action timeout, so a slow page is never mistaken for a changed one) or several elements, the first other recorded candidate that matches exactly one
 * element is used and reported, so a person can accept it. No match at all: the recorded locator fails as before.
 */
/** The key a recorded "Press … in" step sends, in Playwright's press() syntax. */
const PRESS_KEY = /^Press ((?:(?:ControlOrMeta|Control|Meta|Alt|Shift)\+)*(?:Enter|Escape|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Space|Arrow(?:Up|Down|Left|Right)|F\d{1,2}|[A-Z0-9])) in /;
const pressesEnter = (a: ActionItem): boolean => a.kind === 'click' && PRESS_KEY.exec(a.label)?.[1] === 'Enter';

/** A search box picks the highlighted suggestion on Enter. Results often come from another host, so no recorded wait covers them. */
const suggestionLines = (): string[] => [
  '// Enter in a box with suggestions: wait (up to 5 s) until they are showing. Any other field is not delayed.',
  'const suggestionsReady = async (field: Locator) => {',
  "  const suggests = await field.evaluate((el) => el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete')).catch(() => false);",
  '  if (!suggests) return;',
  '  await expect.poll(() => field.evaluate((el) => {',
  "    const active = el.getAttribute('aria-activedescendant');",
  "    const list = document.getElementById(el.getAttribute('aria-controls') ?? el.getAttribute('aria-owns') ?? '');",
  "    return !!(active && document.getElementById(active)) || !!list?.querySelector('[role=\"option\"]');",
  '  }), { timeout: 5000 }).toBe(true).catch(() => {});',
  '};',
  '',
];

const healTargetLines = (): string[] => [
  '// Self-healing: the recorded locator first, then the other recorded ones; only a locator that matches exactly one element is used.',
  'const healTarget = async (actionId: string, candidates: [candidateId: string, selector: string, locator: Locator][]): Promise<Locator> => {',
  '  const recorded = candidates[0][2];',
  '  const unique = async (locator: Locator) => (await locator.count().catch(() => 0)) === 1;',
  '  if (await unique(recorded)) return recorded;',
  "  await recorded.first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});",
  '  if (await unique(recorded)) return recorded;',
  '  for (const [candidateId, selector, locator] of candidates.slice(1)) {',
  '    if (!(await unique(locator))) continue;',
  `    test.info().annotations.push({ type: ${JSON.stringify(HEAL_ANNOTATION)}, description: JSON.stringify({ actionId, candidateId, selector }) });`,
  '    return locator;',
  '  }',
  '  return recorded;',
  '};',
  '',
];

/** Action steps whose element may be healed. Checks never are: a fallback could compare another element's text. */
function healableCandidates(action: ActionItem): { id: string; expression: string }[] {
  if (!action.locator || (action.kind !== 'click' && action.kind !== 'hover' && action.kind !== 'input') || isConsentStep(action)) return [];
  return healCandidates(action.locator);
}

function healLines(action: ActionItem, candidates: readonly { id: string; expression: string }[], indent: string): string[] {
  return [
    `${indent}const target = await healTarget(${JSON.stringify(action.id)}, [`,
    ...candidates.map((c) => `${indent}  [${JSON.stringify(c.id)}, ${JSON.stringify(c.expression)}, ${c.expression}],`),
    `${indent}]);`,
  ];
}

const SAFETY_STEP_TITLE = 'Safety checks: no page error, no 5xx, no console error';

/** The value a step used, in words a report can show. Never a secret: hidden fields and secrets say so. */
function stepData(action: ActionItem, session: Pick<RecordingSession, 'testData'>): string | undefined {
  if (action.kind !== 'input') return undefined;
  if (action.elementType === 'file') return action.inputValue ? `File: ${redactSensitiveText(action.inputValue)}` : 'A file chosen when the test runs';
  if (action.elementType === 'password' || SENSITIVE_LABEL.test(action.label)) return '(hidden)';
  if (action.dataRef) {
    const variable = session.testData?.find((v) => v.name === action.dataRef);
    if (variable?.secret) return '(secret, set when the test runs)';
    const value = variable?.defaultValue || (action.inputValue?.startsWith('TEST_DATA.') ? '' : action.inputValue);
    return value ? redactTypedValue({ label: variable?.fieldLabel || action.label, elementType: action.elementType }, value) : `(test data ${action.dataRef})`;
  }
  return action.inputValue ? redactTypedValue({ label: action.label, elementType: action.elementType }, action.inputValue) : '(supplied when the test runs)';
}

/** Same-origin API paths the replay may wait for: a plain path, no query string, no whitespace. */
const SAFE_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]{0,300}$/;
const SAFE_METHOD = /^[A-Z]{3,7}$/;

/** Wrap one action so the replay waits for the API calls and loaders recorded with it, never a fixed sleep. */
function waitedAction(actionCall: string, action: ActionItem, indent: string): string[] {
  const responses = (action.waits?.responses ?? []).filter((r) => SAFE_METHOD.test(r.method) && SAFE_PATH.test(r.path)).slice(0, 5);
  const loaders = (action.waits?.loadersHidden ?? []).filter((s) => typeof s === 'string' && s.length > 0 && s.length <= 300).slice(0, 5);
  const out: string[] = [];
  if (responses.length > 0) {
    out.push(`${indent}await Promise.all([`);
    for (const r of responses) {
      out.push(
        `${indent}  page.waitForResponse((r) => r.request().method() === ${JSON.stringify(r.method)} && new URL(r.url()).pathname === ${JSON.stringify(r.path)}),`
      );
    }
    out.push(`${indent}  ${actionCall},`, `${indent}]);`);
  } else {
    out.push(`${indent}await ${actionCall};`);
  }
  for (const sel of loaders) out.push(`${indent}await expect(${toPlaywrightLocator(sel)}).toBeHidden();`);
  return out;
}

/** Fields whose values must never appear in a screenshot: passwords, one-time codes, email, phone and card fields, and recorded personal or secret inputs. */
function maskTargets(actions: ActionItem[]): string[] {
  const out = [`p.locator('input[type="password"], input[type="email"], input[type="tel"], input[autocomplete="one-time-code"], input[autocomplete~="email"], input[autocomplete~="tel"], input[autocomplete~="username"], input[autocomplete^="cc-"]')`];
  const seen = new Set<string>();
  for (const a of actions) {
    if (a.kind !== 'input' || !(PII_LABEL.test(a.label) || a.elementType === 'email' || a.elementType === 'tel')) continue;
    const loc = toPlaywrightLocator(a.selector, a.frameSelector).replace(/^page\b/, 'p');
    if (!seen.has(loc)) {
      seen.add(loc);
      out.push(loc);
    }
  }
  return out;
}

const REGRESSION_GUARD = (indent: string) => [
  `${indent}// Safety net: a run fails on these whatever the steps checked.`,
  `${indent}const problems: string[] = [];`,
  `${indent}const appOrigin = new URL(BASE_URL).origin;`,
  `${indent}const watch = (p: Page) => {`,
  `${indent}  p.on('pageerror', (e) => problems.push(\`Uncaught page error: \${e.message}\`));`,
  `${indent}  // "Failed to load resource" lines are the browser's note about a status code; the 5xx rule below covers the ones that matter.`,
  `${indent}  p.on('console', (m) => { if (m.type() === 'error') { evidence.console.push(m.text().slice(0, 300)); if (!/^Failed to load resource/.test(m.text())) problems.push(\`Console error: \${m.text()}\`); } });`,
  `${indent}  p.on('requestfailed', (r) => evidence.failed.push(\`\${r.method()} \${new URL(r.url()).pathname} (\${r.failure()?.errorText ?? 'failed'})\`));`,
  `${indent}  p.on('response', (r) => { if (r.status() >= 400) evidence.failed.push(\`\${r.request().method()} \${new URL(r.url()).pathname} -> \${r.status()}\`); if (r.status() >= 500 && r.url().startsWith(appOrigin)) problems.push(\`\${r.status()} from \${r.request().method()} \${new URL(r.url()).pathname}\`); });`,
  `${indent}  p.on('dialog', onDialog);`,
  `${indent}};`,
  `${indent}watch(page);`,
  `${indent}page.context().on('page', watch);`,
  '',
];

/**
 * Failure evidence, written at the top of a regression spec: a masked full-page JPEG of every open page and a
 * context.json (page address without its query, ARIA snapshot, nearby console errors and failed requests).
 * Both are attached only when the test did not pass, and every attempt gets its own, so a retry that passes
 * does not erase what the first attempt showed.
 */
/** The recording itself goes through a sign-in page (it typed a password or opened a login route). */
function hasLoginPage(actions: ActionItem[]): boolean {
  return actions.some((a) => a.elementType === 'password' || (a.kind === 'navigation' && /\/(log-?in|sign-?in|signin|sso|auth)\b/i.test(navigationRoute(a) ?? '')) || SENSITIVE_LABEL.test(a.label) && a.kind === 'input');
}

const evidenceHooks = (actions: ActionItem[]): string[] => [
  `const evidence = { console: [] as string[], failed: [] as string[] };`,
  `const maskTargets = (p: Page) => [${maskTargets(actions).join(', ')}];`,
  `const bare = (url: string) => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return url; } };`,
  `test.beforeEach(() => { evidence.console.length = 0; evidence.failed.length = 0; });`,
  `test.afterEach(async ({ page }, testInfo) => {`,
  `  if (testInfo.status === testInfo.expectedStatus) return;`,
  `  // The app showed a sign-in page the recording never had: the login ran out during the run. That is not an app bug.`,
  `  const recordedLogin = ${JSON.stringify(hasLoginPage(actions))};`,
  `  // A password box alone is not a sign-in page (docs examples, account settings): the address, title or heading must say so.`,
  `  // Nor is it the login when only the safety net failed: every step still ran.`,
  `  const signInWords = /\\b(log ?in|log-in|sign ?in|sign-in|session (has )?(expired|ended))\\b/i;`,
  `  const looksLikeSignIn = async () => /\\/(log-?in|sign-?in|sso|auth)\\b/i.test(new URL(page.url()).pathname) || signInWords.test(await page.title().catch(() => '')) || (await page.locator('h1:visible, h2:visible').filter({ hasText: signInWords }).count().catch(() => 0)) > 0;`,
  `  const safetyNetOnly = (testInfo.error?.message ?? '').includes('The app reported problems during the run');`,
  `  const expired = !recordedLogin && !safetyNetOnly && new URL(page.url()).origin === new URL(BASE_URL).origin && (await page.locator('input[type="password"]:visible').count().catch(() => 0)) > 0 && (await looksLikeSignIn());`,
  `  if (expired) testInfo.annotations.push({ type: 'session-expired', description: bare(page.url()) });`,
  `  const pages = page.context().pages();`,
  `  for (const [i, p] of pages.entries()) {`,
  `    const file = testInfo.outputPath(i === 0 ? 'screenshot.jpeg' : \`screenshot-page-\${i + 1}.jpeg\`);`,
  `    const shot = await p.screenshot({ path: file, type: 'jpeg', quality: 70, fullPage: true, mask: maskTargets(p), timeout: 10000 }).catch(() => null);`,
  `    if (shot) await testInfo.attach(i === 0 ? 'screenshot' : \`screenshot-page-\${i + 1}\`, { path: file, contentType: 'image/jpeg' });`,
  `  }`,
  `  // An ARIA snapshot can carry typed values, so it is skipped while a password box is on the page.`,
  `  const hasPassword = (await page.locator('input[type="password"]').count().catch(() => 0)) > 0;`,
  `  const aria = hasPassword ? '(skipped: the page has a password field)' : await page.locator('body').ariaSnapshot({ timeout: 5000 }).catch(() => '');`,
  `  const contextFile = testInfo.outputPath('context.json');`,
  `  writeFileSync(contextFile, JSON.stringify({ url: bare(page.url()), pages: pages.map((p) => bare(p.url())), error: testInfo.error?.message?.slice(0, 2000), aria: aria.slice(0, 20000), consoleErrors: evidence.console.slice(-20), failedRequests: evidence.failed.slice(-20) }));`,
  `  await testInfo.attach('context', { path: contextFile, contentType: 'application/json' });`,
  `});`,
  '',
];

/**
 * A step that typed a password. Recordings call the field a "text box" whatever its input type, so the sign is
 * a value that was withheld from a field named like a password.
 */
export function isPasswordStep(a: ActionItem): boolean {
  if (a.kind !== 'input' || a.inputValue || a.dataRef) return false;
  return a.elementType === 'password' || /pass[-_ ]?(word|code|wd|phrase)/i.test(`${a.label} ${a.selector} ${JSON.stringify(a.locator ?? '')}`);
}

/**
 * Whether the recording types a password into the app itself. The value is never stored, so a run has to be
 * given it. Provider sign-in pages are left out: a signed-in run skips those steps.
 */
export function typesOwnPassword(actions: readonly ActionItem[]): boolean {
  return actions.some((a) => isPasswordStep(a) && !a.pageOrigin);
}

/** Whether the recording types a password on an ordinary other site (read from a PARAM_n input, never the app's password). */
export function typesSitePassword(actions: readonly ActionItem[]): boolean {
  return actions.some((a) => isPasswordStep(a) && !!siteOriginOf(a));
}

/**
 * A step that was given longer: every action, page load and check inside it may take that long. The timeouts set
 * for the whole run are put back after it, also when the step is skipped.
 */
function waitLonger(body: string[], sec: number, restore: { action: number; navigation: number }): string[] {
  const ms = sec * 1000;
  const { action, navigation } = restore;
  return [
    `    // This step may take up to ${sec}s.`,
    `    page.context().setDefaultTimeout(${ms});`,
    `    page.context().setDefaultNavigationTimeout(${ms});`,
    '    try {',
    ...body.map((line) => `  ${line
      .replace(/\bawait expect\(/g, `await expect.configure({ timeout: ${ms} })(`)
      .replace(/^(\s*await checkTable\(.*), 5000\);$/, `$1, ${ms});`)
      .replace(/^(\s*await checkPdf\(.*), 15000\);$/, `$1, ${ms});`)
      .replace("state: 'visible', timeout: 5000", `state: 'visible', timeout: ${ms}`)}`),
    '    } finally {',
    `      page.context().setDefaultTimeout(${action});`,
    `      page.context().setDefaultNavigationTimeout(${navigation});`,
    '    }',
  ];
}

/** Whether any step of the test acts inside a closed shadow root, which a replay must open first. */
export function needsOpenShadow(actions: ActionItem[], checkpoints: CheckpointItem[]): boolean {
  return actions.some((a) => a.locator?.closedShadow) || checkpoints.some((c) => c.locator?.closedShadow);
}

/** Constant text, so nothing from a recording reaches it. */
export function openShadowLines(): string[] {
  return [
    '// Some steps are inside closed components. Playwright reaches only open ones, so this test opens them before any page script runs.',
    '// While it runs, page scripts can read inside those components too.',
    'test.beforeEach(async ({ context }) => {',
    '  await context.addInitScript(() => {',
    '    const attach = Element.prototype.attachShadow;',
    "    Element.prototype.attachShadow = function (init) { return attach.call(this, { ...init, mode: 'open' }); };",
    '  });',
    '});',
    '',
  ];
}

export function buildPlaywrightSpec(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[],
  options: SpecOptions = {}
): string {
  const baseOrigin = resolveBaseOrigin(session);
  const regression = options.regression === true;
  // What the run's config sets (see ciExport and the companion); a plain spec has no limit of its own (0).
  const restoreTimeouts = options.runTimeouts ?? (regression ? RUN_TIMEOUTS : { action: 0, navigation: 0 });
  const coverage = computeCoverage(actions);
  /** What each step does and expects, for the regression report. Filled while the steps are written. */
  const stepDetails: StepDetail[] = [];
  const STEP_DETAILS_AT = '  // @@step-details@@';
  const hasDialogs = actions.some((a) => (a.dialogs?.length ?? 0) > 0);
  const hasDropdowns = actions.some((a) => a.kind === 'input' && a.elementType === 'dropdown' && !!a.inputValue);
  const hasDrags = actions.some((a) => !!a.dropTarget);
  const gestures = actions.flatMap((a) => (a.kind === 'click' && replayableGesture(a.gesture) ? [a.gesture!] : []));
  const DATA_HELPERS_AT = '// @@data-helpers@@';
  const steps = collapseDoubleClicks(actions);
  const heals = regression && steps.some((a) => healableCandidates(a).length > 0);
  const hasEnter = steps.some(pressesEnter);
  const hasTables = checkpoints.some((c) => c.kind === 'table');
  const hasPdfs = checkpoints.some((c) => c.kind === 'pdf');
  const hasUploads = actions.some((a) => a.kind === 'input' && a.elementType === 'file');
  const needsLocatorType = hasDropdowns || hasDrags || gestures.length > 0 || heals || hasEnter || hasTables || hasUploads;
  const captures = findCaptures(steps);
  /** Optional steps written so far: action id -> the spec variable that says whether it appeared. */
  const optionalFlags = new Map<string, string>();
  const signIn = signInBlocks(steps);
  const columns = options.dataDriven ? new Map(dataColumns(session, actions).map((c) => [c.actionId, c])) : new Map<string, DataColumn>();
  const driven = columns.size > 0;
  /** A recorded value's expression, read from the current data row when the test is data-driven. */
  const fromRow = (action: ActionItem, expr: string) => {
    const column = columns.get(action.id);
    if (!column) return expr;
    // `??` reads the fallback only when the row has no cell, so a value that must be supplied is not asked for early.
    const variable = session.testData?.find((v) => v.name === action.dataRef);
    return (variable && mustBeSupplied(variable)) || expr.startsWith('requiredData(')
      ? `(row[${JSON.stringify(column.column)}] ?? ${expr})`
      : `pick(row, ${JSON.stringify(column.column)}, ${expr})`;
  };
  const signup = signupValues(session, actions, navigationRoute);
  const data: DynamicData = {
    recordedAt: session.startedAt || actions[0]?.timestamp || 0,
    unique: signup.inline,
    uniqueVariables: signup.variables,
    captured: new Map(),
    used: { date: false, unique: false },
  };
  // A check that showed a shared value reads "TEST_DATA.name": it compares with this run's value.
  for (const v of session.testData ?? []) data.captured?.set(`TEST_DATA.${v.name}`, `TEST_DATA.${v.name}`);
  const needsRequiredData =
    (session.testData ?? []).some(mustBeSupplied) || steps.some((a) => removedInput(a));
  let promptCounter = 0;
  const promptInputs = {
    next: () => {
      promptCounter += 1;
      return `PROMPT_${promptCounter}`;
    },
  };

  const lines: string[] = [
    regression
      ? `import { test, expect, type Dialog, ${needsLocatorType ? 'type Locator, ' : ''}type Page } from '@playwright/test';\nimport { ${driven ? 'existsSync, readFileSync, ' : ''}writeFileSync } from 'node:fs';`
      : `import { test, expect${hasDialogs ? ', type Dialog' : ''}${needsLocatorType ? ', type Locator' : ''}${signIn.size > 0 || hasPdfs ? ', type Page' : ''} } from '@playwright/test';${driven ? "\nimport { existsSync, readFileSync } from 'node:fs';" : ''}`,
    '',
    `const BASE_URL = process.env.BASE_URL ?? ${JSON.stringify(baseOrigin)};`,
    '',
    '// Logged-in app? Save a session once, then pass it in:',
    '//   npx playwright codegen --channel=chrome --save-storage=auth.json <url>   (log in, close the window)',
    '//   Google and Microsoft may refuse a blank automated browser; --channel=chrome (installed Chrome) helps. Sign in yourself.',
    '//   AUTH_STATE_PATH=auth.json npx playwright test',
    `if (process.env.AUTH_STATE_PATH) test.use({ storageState: process.env.AUTH_STATE_PATH });`,
    '',
    ...browserContextLines(session),
    ...permissionLines(actions),
    ...(needsOpenShadow(actions, checkpoints) ? openShadowLines() : []),
    ...basicAuthLines(actions),
    // The test signs in itself: a saved login would skip past its form. No trace, which would hold the password.
    ...(regression && typesOwnPassword(actions) ? [`test.use({ storageState: { cookies: [], origins: [] }, trace: 'off' });`, ''] : []),
    // A password typed on another site: no trace, which would hold it. The saved login of the app stays.
    ...(regression && !typesOwnPassword(actions) && typesSitePassword(actions) ? [`test.use({ trace: 'off' });`, ''] : []),
    DATA_HELPERS_AT,
    ...(hasDropdowns ? selectRecordedLines() : []),
    ...(hasUploads ? uploadFilesLines() : []),
    ...(hasDrags ? dragAndDropLines() : []),
    ...gestureHelperLines(gestures),
    ...(actions.some((a) => !!a.position) ? clickAtLines() : []),
    ...(actions.some((a) => !!a.position && a.kind === 'input') ? typeAtLines() : []),
    ...(actions.some((a) => !!a.scrollReveal) ? revealLines() : []),
    ...(heals ? healTargetLines() : []),
    ...(hasTables ? tableHelperLines() : []),
    ...(hasPdfs ? pdfHelperLines() : []),
    ...(hasEnter ? suggestionLines() : []),
    ...(signIn.size > 0 ? signInHelperLines() : []),
    ...(needsRequiredData ? REQUIRED_DATA_HELPER : []),
    ...testDataLines(session, data),
    ...(driven ? dataRowLines(options.dataDriven?.file, [...columns.values()].map((c) => c.column)) : []),
    ...(regression ? evidenceHooks(actions) : []),
    ...gapWarningLines(session, ''),
    ...(session.aiSummary ? [`// ${session.aiSummary.summary.replace(/\s+/g, ' ')}`] : []),
    ...(driven ? ['for (const [rowIndex, row] of DATA_ROWS.entries()) {'] : []),
    driven
      ? `test(\`${inTemplate(options.title ?? testTitle(session))}\${DATA_ROWS.length > 1 ? \` (data row \${rowIndex + 1})\` : ''}\`, ${testTagOption(session)}async ({ page }) => {`
      : `test(${JSON.stringify(options.title ?? testTitle(session))}, ${testTagOption(session)}async ({ page }) => {`,
    ...(runBudgetMs(steps) > BASE_BUDGET_MS
      ? [`  // Room for a long test, and for the steps that wait or may take longer.`, `  test.setTimeout(${runBudgetMs(steps)});`]
      : []),
    ...(regression
      ? [
          `  test.info().annotations.push({ type: 'coverage', description: ${JSON.stringify(`${coverage.asserted}/${coverage.steps}`)} });`,
          STEP_DETAILS_AT,
          ...dialogHandlerLines(true),
          ...REGRESSION_GUARD('  '),
        ]
      : hasDialogs ? dialogHandlerLines(false) : []),
    ...consentHandlerLines(),
    ...(hasPdfs ? [PDF_TRACK_LINE] : []),
    // The first step's longer wait covers the page it starts on too.
    `  await page.goto(\`\${BASE_URL}${routeText(session.entryRoute, data)}\`${steps[0]?.timeoutSec ? `, { timeout: ${steps[0].timeoutSec * 1000} }` : ''});`,
    '',
  ];

  const unplaced = [...checkpoints].sort((a, b) => a.createdAt - b.createdAt);
  const runtimeInputs: string[] = (session.testData ?? [])
    .filter(mustBeSupplied)
    .map((v) => `${v.envName}: ${v.fieldLabel.replace(/\s+/g, ' ') || v.kind} (${v.secret ? 'secret' : 'personal'}, not stored in this file)`);
  let inputCounter = 0;
  let uploadCounter = 0;
  if (captures.size > 0) {
    lines.push('  // Values the app generates on each run (order numbers, ids), read from the page when they appear.', '  const captured: Record<string, string> = {};');
  }
  // Multi-tab journeys: map each recorded browser tab to an entry in `pages` so a step
  // recorded in the original tab doesn't replay inside a popup (and vice versa).
  const opensTab = (a: ActionItem) => /\(opens in new tab\)$/.test(a.result);
  // A tab can also open from script (window.open) or a form with target="_blank"; the recorder then only
  // knows that later steps come from another tab. Any journey that spans tabs tracks them.
  const recordedTabs = new Set(steps.map((a) => a.sourceTabId).filter((id): id is number => typeof id === 'number'));
  const usesPopups = steps.some(opensTab) || recordedTabs.size > 1;
  if (usesPopups) {
    lines.push(
      '  const pages = [page];',
      '  // The tab a step opened without a link (window.open, form target): the first page this test has not seen yet.',
      '  const nextPage = async () => {',
      '    const known = new Set(pages);',
      "    const opened = page.context().pages().find((p) => !known.has(p)) ?? (await page.context().waitForEvent('page', { timeout: 15000 }).catch(() => { throw new Error('Expected a new tab or window to open here, but none did (blocked popup or changed flow?)'); }));",
      '    await opened.waitForLoadState();',
      '    pages.push(opened);',
      '    return opened;',
      '  };',
      '  // A step recorded in a tab the replay has closed: fall back to the newest open page instead of failing on a dead one.',
      '  const pageOrOpen = (i: number) => (pages[i] && !pages[i].isClosed() ? pages[i] : [...pages].reverse().find((p) => !p.isClosed()) ?? pages[0]);'
    );
  }
  const tabToPage = new Map<number, number>();
  const pendingPopups: number[] = [];
  let currentPage = 0;
  let pageCount = 1;
  for (const [index, action] of steps.entries()) {
    const baseLabel = action.pageName
      ? `[${action.pageName}] Step ${action.step}: ${stepTitle(action)}`
      : `Step ${action.step}: ${stepTitle(action)}`;
    const warnings = locatorWarnings(action);
    const stepLabel = warnings.length > 0 ? `⚠ ${baseLabel}` : baseLabel;
    const optional = isOptionalStep(action);
    const assertOf = action.id.endsWith('-assert') ? optionalFlags.get(action.id.slice(0, -'-assert'.length)) : undefined;
    if (optional && !assertOf) {
      optionalFlags.set(action.id, `shown${action.step}`);
      lines.push(`  let shown${action.step} = true;`);
    }
    const block = signIn.get(action.id);
    if (block?.leaderId === action.id) lines.push(`  let ${block.flag} = true;`);
    if (action.decides) lines.push(`  let ${action.decides} = false;`);
    // A side of an If that was not chosen never starts, so the report shows its steps as not taken.
    const guard = action.branch?.map((b) => (b.is ? b.flag : `!${b.flag}`)).join(' && ');
    lines.push(`  ${guard ? `if (${guard}) ` : ''}await test.step(${JSON.stringify(stepLabel)}, async () => {`);
    const bodyFrom = lines.length;
    // A skipped sign-in never opened its provider tab: return before looking for it.
    if (block && block.leaderId !== action.id) lines.push(`    if (!${block.flag}) return;`);
    if (action.pauseSec) lines.push(`    await page.waitForTimeout(${action.pauseSec * 1000});`);
    if (regression) {
      const expected = options.stepExpected?.[action.step];
      stepDetails.push(
        action.kind === 'checkpoint'
          ? { title: stepLabel, type: 'check', action: action.decides ? 'Choose a path' : 'Check the page', verify: redactSensitiveText(stepTitle(action)), ...(expected ? { expected: redactSensitiveText(expected) } : {}), ...(guard ? { branch: true } : {}) }
          : { title: stepLabel, type: 'action', action: redactSensitiveText(stepTitle(action)), ...(stepData(action, session) ? { data: stepData(action, session) } : {}), ...(expected ? { expected: redactSensitiveText(expected) } : {}), ...(guard ? { branch: true } : {}) }
      );
    }
    const resolved = action.locator ? renderLocator(action.locator) : null;
    let loc = fillData(resolved?.expression ?? toPlaywrightLocator(action.selector, action.frameSelector), data);
    for (const warning of warnings) lines.push(`    // WARNING: ${warning.replace(/\s+/g, ' ')}`);
    if (usesPopups && typeof action.sourceTabId === 'number') {
      let target = tabToPage.get(action.sourceTabId);
      if (target === undefined) {
        // First step seen from this tab: the newest popup (or the original tab, if none yet).
        target = pendingPopups.length > 0 ? pendingPopups[pendingPopups.length - 1] : tabToPage.size === 0 ? 0 : undefined;
        pendingPopups.length = 0;
        if (target === undefined) {
          // A tab the recording never saw open by a link: the previous step opened it some other way.
          lines.push(`    page = await nextPage();`, `    await page.bringToFront();`);
          target = pageCount;
          currentPage = target;
          pageCount += 1;
        }
        tabToPage.set(action.sourceTabId, target);
      }
      if (target !== currentPage) {
        lines.push(`    page = pageOrOpen(${target});`);
        lines.push(`    await page.bringToFront();`);
        currentPage = target;
      }
    }
    if (block?.leaderId === action.id) {
      // Signing in through ${block.origin}: skipped when the run starts signed in (a saved or browser login).
      const probe = action.pageOrigin
        ? `page.waitForURL((url) => url.origin === ${JSON.stringify(block.origin)}, { timeout: 8000 }).then(() => true, () => false)`
        : action.kind === 'navigation'
          ? `page.waitForURL((url) => url.origin === ${JSON.stringify(block.origin)}, { timeout: 8000 }).then(() => true, () => false)`
          : `${loc}.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)`;
      lines.push(
        `    // Sign-in through ${commentText(block.origin)}: done only when the run is not already signed in.`,
        `    ${block.flag} = await ${probe};`,
        `    if (!${block.flag}) {`,
        `      test.info().annotations.push({ type: 'sign-in', description: 'Already signed in: the recorded sign-in steps were skipped' });`,
        `      return;`,
        `    }`
      );
      if (action.pageOrigin) lines.push(`    await assertSignInNotBlocked(page);`);
    } else if (block) {
      // A step on the provider's page: skipped when signed in already, or when the provider sent the browser back on its own.
      if (action.kind !== 'navigation') lines.push(`    if (!page.url().startsWith(${JSON.stringify(action.pageOrigin ?? block.origin)})) return;`);
      if (action.pageOrigin) lines.push(`    await assertSignInNotBlocked(page);`);
    }
    if (assertOf) {
      // The check of a step that only happens on some runs: skipped with it.
      lines.push(`    if (!${assertOf}) return;`);
    } else if (optional && action.kind !== 'navigation' && !(action.kind === 'checkpoint' && unplaced.some((c) => c.createdAt === action.timestamp && c.selector === action.selector && c.kind === 'url_matches'))) {
      const flag = `shown${action.step}`;
      lines.push(
        `    // Shown on some runs only (a prompt, survey or offer): done when it appears, skipped when it does not.`,
        `    ${flag} = await ${loc}.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);`,
        `    if (!${flag}) {`,
        `      test.info().annotations.push({ type: 'optional-step', description: ${JSON.stringify(`Step ${action.step} did not appear on this run and was skipped`)} });`,
        `      return;`,
        `    }`
      );
    }
    if (action.scrollReveal) {
      const list = action.scrollReveal.container ? toPlaywrightLocator(action.scrollReveal.container, action.frameSelector) : toPlaywrightLocator(':root', action.frameSelector);
      lines.push(`    await revealByScrolling(${list}, ${loc}, '${action.scrollReveal.direction === 'up' ? 'up' : 'down'}');`);
    }
    const dialogLines = dialogStepLines(action, '    ', promptInputs);
    lines.push(...dialogLines.before);
    const healWith = regression ? healableCandidates(action) : [];
    if (healWith.length > 0) {
      lines.push(...healLines(action, healWith, '    '));
      loc = 'target';
    }
    if (isConsentStep(action)) {
      // Shown on some runs only (it depends on cookies from earlier runs); the banner handler above accepts it.
      lines.push(`    // Cookie or consent banner: accepted whenever it appears, so this step never fails when it does not.`);
      lines.push(`    await ${loc}.click({ timeout: 3000 }).catch(() => {});`);
    } else if (action.kind === 'hover') {
      lines.push(`    await ${loc}.hover();`);
    } else if (action.kind === 'click' && action.dropTarget) {
      const target = fillData(action.dropTarget.locator ? renderLocator(action.dropTarget.locator).expression : toPlaywrightLocator(action.dropTarget.selector, action.frameSelector), data);
      const at = dropPoint(action.dropTarget.position);
      const mode = action.dropTarget.mode === 'mouse' ? 'mouse' : 'html5';
      lines.push(...waitedAction(`dragAndDrop(${loc}, ${target}, { x: ${at.x}, y: ${at.y} }, '${mode}')`, action, '    '));
    } else if (action.kind === 'click' && replayableGesture(action.gesture)) {
      lines.push(...waitedAction(gestureCall(loc, replayableGesture(action.gesture)!), action, '    '));
    } else if (action.kind === 'click') {
      // A recorded key in Playwright's press() syntax: Enter, ArrowDown, ControlOrMeta+K, Alt+Shift+N...
      const pressMatch = action.label.match(PRESS_KEY);
      if (pressMatch?.[1]) {
        if (pressMatch[1] === 'Enter') lines.push(`    await suggestionsReady(${loc});`);
        lines.push(...waitedAction(`${loc}.press(${JSON.stringify(pressMatch[1])})`, action, '    '));
      } else if (action.elementType === 'checkbox') {
        const method = action.result === 'Unchecked' ? 'uncheck' : 'check';
        lines.push(...waitedAction(`${loc}.${method}()`, action, '    '));
      } else if (action.position) {
        const at = dropPoint(action.position);
        const button = /^Right-click\b/.test(action.label) ? ", 'right'" : '';
        lines.push(...waitedAction(`clickAt(${loc}, { x: ${at.x}, y: ${at.y} }${button})`, action, '    '));
      } else if (/^Double-click\b/.test(action.label)) {
        lines.push(...waitedAction(`${loc}.dblclick()`, action, '    '));
      } else if (/^Right-click\b/.test(action.label)) {
        lines.push(...waitedAction(`${loc}.click({ button: 'right' })`, action, '    '));
      } else if (/\(starts a download\)$/.test(action.result)) {
        // The click saves a file: wait for it and check it finished, instead of a navigation.
        lines.push(`    const [download] = await Promise.all([page.waitForEvent('download'), ${loc}.click()]);`);
        lines.push(`    expect(await download.failure(), 'The download did not finish').toBeNull();`);
        lines.push(`    test.info().annotations.push({ type: 'download', description: download.suggestedFilename() });`);
      } else if (/\(opens in new tab\)$/.test(action.result)) {
        // The click opens a new tab: follow it so later steps run in the right page.
        lines.push(`    const [popup] = await Promise.all([page.context().waitForEvent('page'), ${loc}.click()]);`);
        lines.push(`    await popup.waitForLoadState();`);
        lines.push(`    pages.push(popup);`);
        lines.push(`    page = popup;`);
        currentPage = pageCount;
        pendingPopups.push(pageCount);
        pageCount += 1;
      } else {
        lines.push(...waitedAction(`${loc}.click()`, action, '    '));
      }
    } else if (action.kind === 'input') {
      const at = action.position ? dropPoint(action.position) : null;
      const fill = (value: string) => (at ? `typeAt(${loc}, { x: ${at.x}, y: ${at.y} }, ${value})` : `${loc}.fill(${value})`);
      if (action.elementType === 'file') {
        uploadCounter += 1;
        const name = `UPLOAD_${uploadCounter}`;
        runtimeInputs.push(`${name}: path(s) of the file(s) to upload, comma-separated; without it a stand-in file with the recorded name is uploaded (recorded: ${(action.inputValue ?? '').replace(/\s+/g, ' ')})`);
        const recorded = (action.inputValue ?? '').split(/,\s*/).map((n) => n.trim()).filter(Boolean);
        lines.push(`    await ${loc}.setInputFiles(await uploadFiles(${loc}, ${JSON.stringify(name)}, ${JSON.stringify(recorded)}));`);
      } else if (action.elementType === 'dropdown' && action.inputValue && !action.dataRef && !removedInput(action)) {
        lines.push(`    await selectRecorded(${loc}, ${fromRow(action, typedExpression(action, data))});`);
      } else if (action.elementType === 'dropdown' && action.dataRef) {
        lines.push(`    await selectRecorded(${loc}, ${fromRow(action, `TEST_DATA.${action.dataRef}`)});`);
      } else if (action.dataRef) {
        lines.push(`    await ${fill(fromRow(action, `TEST_DATA.${action.dataRef}`))};`);
      } else if (removedInput(action)) {
        // Not PARAM_n: the companion keeps those from the caller's environment.
        const { name, field } = removedInput(action)!;
        runtimeInputs.push(`${name}: value for "${field}" (removed when the test case was shared)`);
        const value = fromRow(action, `requiredData(${JSON.stringify(name)}, ${JSON.stringify(field)})`);
        lines.push(action.elementType === 'dropdown' ? `    await selectRecorded(${loc}, ${value});` : `    await ${fill(value)};`);
      } else if (action.inputValue) {
        lines.push(`    await ${fill(fromRow(action, typedExpression(action, data)))};`);
      } else {
        inputCounter += 1;
        runtimeInputs.push(`PARAM_${inputCounter}: value for "${action.label.replace(/\s+/g, ' ')}"`);
        // BH_STEP_PASS is the app's password; another site's password is its own input.
        const runPassword = regression && isPasswordStep(action) && !siteOriginOf(action) ? ' ?? process.env.BH_STEP_PASS' : '';
        lines.push(`    await ${fill(`process.env.PARAM_${inputCounter}${runPassword} ?? ''`)};`);
      }
    } else if (action.kind === 'navigation' && isBasicAuthStep(action)) {
      lines.push('    // The app asked for a browser sign-in dialog; httpCredentials (BASIC_AUTH_USER, BASIC_AUTH_PASS) answers it.');
    } else if (action.kind === 'navigation' && isRedirectHop(action, steps[index + 1])) {
      lines.push(`    // Redirect: ${commentText(navigationRoute(action) ?? action.label)} led straight on to the next page; replay never sees this hop.`);
    } else if (action.kind === 'navigation') {
      const navRoute = navigationRoute(action);
      // A hop written as a comment never happens in the replay, so what caused this page is the step before it.
      let prev = previousOnPath(steps, index);
      for (let at = prev ? steps.indexOf(prev) : -1; prev && prev.kind === 'navigation' && isRedirectHop(prev, steps[at + 1]); at = prev ? steps.indexOf(prev) : -1) {
        prev = previousOnPath(steps, at);
      }
      const history = historyNavigationOfLabel(action.label);
      // Back from a sign-in or payment provider: the provider decides when, and the address carries a fresh code.
      const returning = !!prev && (isProviderPage(prev) || (!!prev.externalOrigin && !!flowKindOf(prev.externalOrigin)));
      // Another site than the previous step's: the address must be on that origin. Steps on one origin keep the path-only check.
      const site = siteOriginOf(action);
      const siteOrigin = safeOrigin(site) ?? undefined;
      const originCheck = siteOriginOf(prev) !== site ? (siteOrigin ? JSON.stringify(siteOrigin) : 'new URL(BASE_URL).origin') : undefined;
      // A Back or Reload a moment after a click is what the click did (a page's own Back button, location.reload()): wait for it.
      const pageCaused = !!history && isCausedByPreviousStep(prev, action, 1000);
      if (history && !pageCaused) {
        // The browser's own Back, Forward or Reload: never "caused by" the click before it, so a quick Back does not wait for a URL it already has.
        lines.push(`    await page.${history === 'back' ? 'goBack' : history === 'forward' ? 'goForward' : 'reload'}();`);
        if (navRoute && history !== 'reload') lines.push(`    await page.waitForURL(${urlMatcher(navRoute, undefined, data)});`);
      } else if (site !== undefined && !siteOrigin) {
        lines.push(`    // WARNING: This step ran on another site, but its address (${commentText(JSON.stringify(site))}) is not a web origin. Nothing to replay.`);
      } else if (navRoute && (isCausedByPreviousStep(prev, action, 5000) || returning || hasVolatileParams(navRoute))) {
        // Caused by the previous step: wait for it instead of reloading the page.
        const after = prev ? signIn.get(prev.id) : undefined;
        lines.push(`    await page.waitForURL(${urlMatcher(navRoute, originCheck, data)}${returning ? ', { timeout: 60000 }' : ''})${after ? '.catch(async (error) => { await assertSignInNotBlocked(page); throw error; })' : ''};`);
      } else if (navRoute) {
        if (siteOrigin) {
          lines.push(`    // Runs on ${commentText(siteOrigin)}, another site than the app.`);
          lines.push(`    await page.goto(${JSON.stringify(siteOrigin)} + \`${routeText(navRoute, data)}\`);`);
        } else {
          lines.push(`    await page.goto(\`\${BASE_URL}${routeText(navRoute, data)}\`);`);
        }
        if (regression) {
          lines.push(`    await expect(page).toHaveURL(${urlMatcher(navRoute, siteOrigin ? JSON.stringify(siteOrigin) : undefined, data)});`);
        }
      } else if (action.externalOrigin && flowKindOf(`${action.externalOrigin}/`) === 'payment') {
        lines.push(`    await page.waitForURL((url) => url.origin === ${JSON.stringify(action.externalOrigin)}, { timeout: 30000 });`);
      } else if (action.externalOrigin) {
        if (!signIn.has(action.id)) lines.push(`    // Recorded: the browser left the app here (${action.externalOrigin}). Nothing to replay.`);
      } else {
        lines.push(`    await ${loc}.click();`);
      }
    } else if (action.kind === 'checkpoint') {
      // A checkpoint is recorded as a timeline action too. Emit the real assertion
      // (URL / text / visibility) here, at the point in the journey it was added.
      const cp = unplaced.find(
        (c) => c.createdAt === action.timestamp && c.selector === action.selector
      );
      if (cp) {
        unplaced.splice(unplaced.indexOf(cp), 1);
        if (action.decides) {
          lines.push(
            '    try {',
            ...checkpointLines(cp, '      ', data),
            `      ${action.decides} = true;`,
            '    } catch {',
            '      // The condition does not hold: the "no" steps run.',
            '    }',
            `    test.info().annotations.push({ type: 'branch', description: ${JSON.stringify(`Step ${action.step}: `)} + (${action.decides} ? 'yes' : 'no') });`
          );
        } else {
          lines.push(...checkpointLines(cp, '    ', data));
        }
      }
    }
    lines.push(...dialogLines.after);
    for (const c of captures.get(action.id) ?? []) data.captured?.set(c.value, `captured.${c.name}`);
    if (action.replacesRef) {
      const now = action.dataRef ? `TEST_DATA.${action.dataRef}` : JSON.stringify(action.inputValue ?? '');
      data.captured?.set(`TEST_DATA.${action.replacesRef}`, fromRow(action, now));
    }
    const column = columns.get(action.id);
    if (column && action.inputValue) {
      // Text checks that show a typed value follow the data row too ("Welcome <name>").
      const variable = action.dataRef ? session.testData?.find((v) => v.name === action.dataRef) : undefined;
      const shown = variable ? variable.defaultValue : action.inputValue;
      if (variable) data.captured?.set(`TEST_DATA.${variable.name}`, fromRow(action, `TEST_DATA.${variable.name}`));
      const expr = variable ? `TEST_DATA.${variable.name}` : typedExpression(action, data);
      if (shown && shown.length >= 3 && !variable?.secret) data.captured?.set(shown, fromRow(action, expr));
    }
    lines.push(...captureLines(captures.get(action.id) ?? [], '    '));
    if (action.timeoutSec) lines.push(...waitLonger(lines.splice(bodyFrom), action.timeoutSec, restoreTimeouts));
    lines.push(`  });`);
  }

  // Checkpoints that have no matching timeline action (e.g. imported sessions) go last.
  for (const cp of unplaced) {
    if (regression) {
      const title = `Checkpoint: ${cp.kind} ${cp.expectedValue}`;
      stepDetails.push({ title, type: 'check', action: 'Check the page', verify: redactSensitiveText(title) });
    }
    lines.push(`  await test.step(${JSON.stringify(`Checkpoint: ${cp.kind} ${cp.expectedValue}`)}, async () => {`);
    lines.push(...checkpointLines(cp, '    ', data));
    lines.push(`  });`);
  }

  if (regression) {
    stepDetails.push({ title: SAFETY_STEP_TITLE, type: 'safety', action: 'Watch the page while the test runs', expected: 'No uncaught page error, no 5xx from the app, no console error', verify: 'Nothing reported a problem' });
    lines.push(
      `  await test.step(${JSON.stringify(SAFETY_STEP_TITLE)}, async () => {`,
      `    // Let late requests and errors from the last step arrive (bounded; apps that never go idle are not waited on).`,
      `    await Promise.all(page.context().pages().map((p) => p.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {})));`,
      `    expect(problems, "The app reported problems during the run").toEqual([]);`,
      `  });`
    );
  }
  lines.push(`});`);
  if (driven) lines.push('}');
  if (regression) {
    const at = lines.indexOf(STEP_DETAILS_AT);
    const details = stepDetails.slice(0, MAX_STEP_DETAILS).map(clampDetail);
    if (at !== -1) lines[at] = `  test.info().annotations.push({ type: ${JSON.stringify(STEP_DETAILS_ANNOTATION)}, description: ${JSON.stringify(JSON.stringify(details))} });`;
  }
  const helpersAt = lines.indexOf(DATA_HELPERS_AT);
  if (helpersAt !== -1) lines.splice(helpersAt, 1, ...dynamicDataHelperLines(data.used));
  for (let n = 1; n <= promptCounter; n += 1) runtimeInputs.push(`PROMPT_${n}: text to type into a prompt dialog (looked secret, not stored in this file)`);
  if (runtimeInputs.length > 0) {
    const at = lines.indexOf('// Logged-in app? Save a session once, then pass it in:');
    lines.splice(at, 0, '// Runtime inputs (set as environment variables):', ...runtimeInputs.map((r) => `//   ${r}`), '');
  }
  return lines.join('\n');
}

const COPY_SCRIPT = `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){var t=document.getElementById(b.getAttribute('data-copy'));navigator.clipboard.writeText(t.textContent).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy script'},1500)})})})`;

function htmlDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Branded, self-contained HTML of the recorded test: what was done, what is checked, and the Playwright script to rerun it. */
export function buildTestCaseHtml(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const ai = session.aiSummary;
  const title = ai ? ai.title : `${session.targetLabel} journey`;
  const startedAt = new Date(session.startedAt);
  const dateLabel = Number.isNaN(startedAt.getTime())
    ? '—'
    : `${startedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const totalMs = actions.reduce((sum, action) => sum + (action.durationMs || 0), 0);

  const kpis: [string, string][] = [
    [String(actions.length), 'Steps'],
    [String(checkpoints.length), 'Verification checkpoints'],
    [String(new Set(actions.map((a) => a.pageName).filter(Boolean)).size || 1), 'Pages visited'],
    [htmlDuration(totalMs), 'Recorded time'],
  ];

  const stepRows = actions.map((action) => {
    const fullSelector = action.frameSelector ? `${action.frameSelector} >> ${action.selector}` : action.selector;
    const warnings = locatorWarnings(action);
    return `<tr><td>${action.step}</td><td>${escapeHtml(action.pageName || '—')}</td>
<td><strong>${escapeHtml(stepTitle(action))}</strong>${warnings.map((w) => `<div class="note">⚠ ${escapeHtml(w)}</div>`).join('')}</td>
<td><span class="chip c-info">${escapeHtml(action.elementType || action.kind)}</span></td>
<td><code>${escapeHtml(fullSelector)}</code></td><td>${escapeHtml(action.result)}</td></tr>`;
  }).join('');

  const testDataBlock = session.testData?.length
    ? `<section><h2>Test data</h2><table><thead><tr><th>Variable</th><th>Environment variable</th><th>Field</th><th>Value</th></tr></thead><tbody>${
        session.testData.map((v) => `<tr><td><code>${escapeHtml(v.name)}</code></td><td><code>${escapeHtml(v.envName)}</code></td><td>${escapeHtml(v.fieldLabel || v.kind)}</td><td>${v.secret ? '<span class="note">secret: set the environment variable</span>' : `<code>${escapeHtml(v.defaultValue)}</code>`}</td></tr>`).join('')
      }</tbody></table></section>`
    : '';

  const externalGaps = (session.gaps ?? []).filter((gap) => gap.externalOrigin);
  const warningsBlock = externalGaps.length
    ? `<section><h2>Warnings</h2><div class="card"><ul>${externalGaps.map((gap) => `<li>⚠ ${escapeHtml(gap.reason)}</li>`).join('')}</ul></div></section>`
    : '';

  const checkpointBlock = checkpoints.length
    ? `<section><h2>Verification checkpoints</h2><table><thead><tr><th>#</th><th>Page</th><th>Check</th><th>Target</th><th>Expected</th><th>Result</th></tr></thead><tbody>${
        checkpoints.map((cp, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(cp.pageName || '—')}</td><td>${escapeHtml(cp.kind)}${cp.kind === 'hidden' ? (cp.requireExists === false ? '<div class="note">⚠ passes if the element is removed</div>' : '<div class="note">element must exist</div>') : ''}</td><td><code>${escapeHtml(cp.selector)}</code></td><td>${escapeHtml(cp.expectedValue)}</td><td><span class="chip c-${cp.status}">${escapeHtml(cp.status)}</span><div class="note">${escapeHtml(cp.actualValue)}</div></td></tr>`).join('')
      }</tbody></table></section>`
    : '';

  const failedCheckpoints = checkpoints.filter((cp) => cp.status === 'fail').length;
  const summaryCard = ai
    ? `<section><div class="card"><h3>Summary</h3><p style="margin:4px 0 0">${escapeHtml(ai.summary)}</p>${ai.tags.length ? `<p class="note">${ai.tags.map((t) => `<span class="chip c-info">${escapeHtml(t)}</span>`).join(' ')}</p>` : ''}</div></section>`
    : '';

  const header = brandHeader({
    title: `Test case: ${title}`,
    subtitle: `${session.targetLabel} · ${session.origin}`,
    meta: [`Entry route ${session.entryRoute}`, `Recorded ${dateLabel}`, `Session ${session.id.slice(0, 8)}`],
  });

  const body = `<section><div class="kpis" style="margin-top:0">${kpis
    .map(([n, l]) => `<div class="kpi"><div class="n">${escapeHtml(n)}</div><div class="l">${escapeHtml(l)}</div></div>`)
    .join('')}${failedCheckpoints > 0 ? `<div class="kpi"><div class="n" style="color:var(--high)">${failedCheckpoints}</div><div class="l">Checkpoints failed when recorded</div></div>` : ''}</div></section>
${summaryCard}
<section><h2>Test steps</h2>${actions.length
    ? `<table><thead><tr><th>Step</th><th>Page</th><th>Action</th><th>Element</th><th>Selector</th><th>Expected result</th></tr></thead><tbody>${stepRows}</tbody></table>`
    : '<p class="empty">No steps were recorded.</p>'}</section>
${checkpointBlock}
${testDataBlock}
${warningsBlock}
<section><h2>Playwright script<button class="copy" type="button" data-copy="spec">Copy script</button></h2>
<pre class="script" id="spec">${escapeHtml(buildPlaywrightSpec(session, actions, checkpoints))}</pre>
<p class="note">Run it with <code>npx playwright test</code>. Set <code>BASE_URL</code> to point it at another environment.</p></section>
${brandFooter(`Session ${session.id}`, 'Generated by Bhramastra from a recorded session.')}`;

  return htmlDocument({ title: `Bhramastra Test Case: ${title}`, header, body, script: COPY_SCRIPT });
}

export async function downloadFile(
  filename: string,
  content: BlobPart,
  mimeType: string
): Promise<void> {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  if (
    typeof chrome !== 'undefined' &&
    typeof chrome.downloads !== 'undefined' &&
    typeof chrome.downloads.download === 'function'
  ) {
    try {
      await chrome.downloads.download({
        url,
        filename,
        saveAs: false,
      });
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return;
    } catch {
      // Fall back to anchor download
    }
  }

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
