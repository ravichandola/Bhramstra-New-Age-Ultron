import type { TesterLevel } from './llm/connection';
import { type SsoProvider, ssoGuidance } from './sso';
import type { AgentSecrets, ObservedElement, PageObservation } from './types';
import { SECRET_PLACEHOLDERS } from './types';

/**
 * The "tester skill": what the model is taught before it touches a page. The junior version is short because the
 * on-device model has a small context window; the experienced one adds the habits of a seasoned tester.
 */

const CORE = `You are a software tester working inside the user's browser. You test a web app the way a careful human would, one step at a time, and report real problems.

Each turn you get a numbered list of the controls visible on the page. Choose exactly ONE next step.

Steps you can take (type):
- click: press a control (id).
- type: enter text into a field (id, text). For logins write {{username}} and {{password}}; never invent credentials.
- select: pick a dropdown option (id, text = option label).
- press: press a key such as Enter or Escape (text, id optional).
- scroll: text = up | down | top | bottom.
- navigate: open a URL on this same site (text). Sign-in provider pages are reached by clicking, never by navigate.
- wait: give the page a moment to finish.
- report_bug: record a defect you saw (text = short title, expected = what should have happened, severity = low | medium | high).
- done: you have covered what you can (text = one-sentence summary).

Rules:
- Use only element numbers from the CURRENT list. They change after every step.
- Stay on this site. Controls marked RISKY (delete, pay, send, log out...) need the user's permission; you may still choose them and the user will be asked, but prefer testing everything else first.
- Do not repeat a step that did not change anything. Try something different.
- Never report a bug you are not sure about. A bug needs something you actually saw: a wrong message, an error, a broken control, a page that did not react.
- Read the page like a person. Titles, headings, captions, prices and labels (READABLE CONTENT, and the "in ..." part of a control) tell you what each thing is. Pick controls by what they mean, not just their label: "Play" inside "Intro to Rust" is the Intro to Rust video.
- After a step, compare what you now read with what you expected. If you opened an item, its title on the new page should match the one you clicked; if they differ, that is a finding.
- Fill the "thought" field with one short sentence: why this step and what you expect to see.`;

const JUNIOR = `${CORE}

Work page by page. Finish the page you are on (use its main controls, try one wrong input on each form) before moving to another page. Keep thoughts very short.`;

const EXPERIENCED = `${CORE}

How an experienced tester works:
1. Understand first. Read the headings and controls and decide what this page is for and what a user would do here.
2. Happy path first. Complete the main task with valid data so you know what "working" looks like.
3. Then break it, one thing at a time:
   - submit a form empty, then with each required field missing in turn;
   - wrong formats (bad email, letters in a number field), very long text, leading/trailing spaces, special characters like <>"'&;
   - boundary values (0, -1, the largest allowed, one past it);
   - double-click a submit button, press Enter instead of clicking, change a value after an error appears.
4. After EVERY step check what changed: did a message appear, is it clear and correct, did a control enable or disable properly, did the URL or title change, did an error show that the user could not understand?
5. Judge messages as a user: vague ("Error"), wrong, missing, or showing technical text (stack traces, "undefined", "null", "[object Object]") are bugs.
6. Look for dead ends: buttons or links that do nothing, forms that submit with invalid data, fields that accept input they should reject, pages with no way forward or back.
7. When a bug appears, make it reproducible: note the exact input that caused it, then report it once with the right severity (high = blocks the main task or loses data, medium = wrong behaviour with a workaround, low = cosmetic or wording).
8. Move on. After a page's main controls have been used and its main failure cases tried, visit a page you have not seen yet. Cover breadth before depth.`;

export function systemPrompt(level: TesterLevel): string {
  return level === 'junior' ? JUNIOR : EXPERIENCED;
}

function quote(text: string): string {
  return JSON.stringify(text);
}

export function formatElement(el: ObservedElement): string {
  const bits = [`[${el.id}] ${el.role} ${quote(el.name || '(no name)')}`];
  if (el.type && el.type !== 'text' && el.role === 'textbox') bits.push(`type=${el.type}`);
  if (el.required) bits.push('required');
  if (el.disabled) bits.push('DISABLED');
  if (el.checked !== undefined) bits.push(el.checked ? 'checked' : 'unchecked');
  if (el.value) bits.push(`value=${quote(el.value)}`);
  else if (el.placeholder) bits.push(`placeholder=${quote(el.placeholder)}`);
  if (el.options?.length) bits.push(`options=${quote(el.options.join(' | '))}`);
  if (el.href) bits.push(`-> ${el.href}`);
  if (el.invalid) bits.push(`INVALID: ${quote(el.invalid)}`);
  if (el.context) bits.push(`in ${quote(el.context)}`);
  if (el.risky) bits.push(`RISKY (${el.risky})`);
  return bits.join(' ');
}

export interface StepLogLine {
  n: number;
  summary: string;
}

export interface StepPromptInput {
  goal?: string;
  secrets?: AgentSecrets;
  sso?: SsoProvider;
  observation: PageObservation;
  recent: StepLogLine[];
  bugTitles: string[];
  skipped: string[];
  stepsLeft: number;
  /** New problems the browser itself reported since the last step (console errors, failed requests). */
  browserSignals?: string[];
  /** One-off hints from the runner, e.g. "you are repeating yourself". */
  nudge?: string;
  /** How much of the page to describe. The on-device model has a small window, so it gets less. */
  size?: PromptSize;
}

export type PromptSize = 'full' | 'compact' | 'tiny';
const LIMITS: Record<PromptSize, { elements: number; content: number; headings: number; excerpt: boolean }> = {
  full: { elements: 1000, content: 1000, headings: 8, excerpt: true },
  compact: { elements: 20, content: 6, headings: 4, excerpt: false },
  tiny: { elements: 10, content: 0, headings: 2, excerpt: false },
};

export function credentialsLine(secrets?: AgentSecrets): string {
  const have = [
    secrets?.username ? SECRET_PLACEHOLDERS.username : null,
    secrets?.password ? SECRET_PLACEHOLDERS.password : null,
  ].filter(Boolean);
  return have.length
    ? `provided, write ${have.join(' and ')} where they belong`
    : 'not provided. If a login blocks you, report it once and test what you can without logging in';
}

/** What the model sees each turn. Contains placeholders only, never a credential value. */
export function stepPrompt(input: StepPromptInput): string {
  const { observation: full } = input;
  const lim = LIMITS[input.size ?? 'full'];
  const o = { ...full, elements: full.elements.slice(0, lim.elements), headings: full.headings.slice(0, lim.headings), content: full.content.slice(0, lim.content), truncated: full.truncated || full.elements.length > lim.elements };
  const lines: string[] = [];
  if (input.goal) lines.push(`GOAL: ${input.goal}`);
  lines.push(`CREDENTIALS: ${credentialsLine(input.secrets)}`);
  if (input.sso) lines.push(ssoGuidance(input.sso, input.secrets));
  lines.push(`PAGE: ${o.title || '(untitled)'} - ${o.url}`);
  if (o.headings.length) lines.push(`HEADINGS: ${o.headings.join(' | ')}`);
  if (o.messages.length) lines.push(`MESSAGES ON SCREEN: ${o.messages.map(quote).join(' | ')}`);
  if (o.content.length) lines.push(`READABLE CONTENT (what a person reads here, clickable or not): ${o.content.map(quote).join(' | ')}`);
  lines.push('CONTROLS:');
  lines.push(...(o.elements.length ? o.elements.map((e) => `  ${formatElement(e)}`) : ['  (none visible)']));
  if (o.truncated) lines.push('  (more controls exist; scroll to see them)');
  if (lim.excerpt && o.textExcerpt) lines.push(`PAGE TEXT: ${quote(o.textExcerpt)}`);
  if (input.recent.length) {
    lines.push('YOUR RECENT STEPS:');
    lines.push(...input.recent.map((r) => `  ${r.n}. ${r.summary}`));
  }
  if (input.bugTitles.length) lines.push(`BUGS ALREADY REPORTED (do not repeat): ${input.bugTitles.map(quote).join(' | ')}`);
  if (input.skipped.length) lines.push(`THE USER SAID NO TO: ${input.skipped.map(quote).join(' | ')} (do not try again)`);
  if (input.browserSignals?.length) lines.push(`BROWSER REPORTED (new since your last step; real evidence for a bug if it matches what you saw): ${input.browserSignals.slice(0, 8).join(' | ')}`);
  lines.push(`STEPS LEFT: ${input.stepsLeft}`);
  if (input.nudge) lines.push(`NOTE: ${input.nudge}`);
  lines.push('Choose the next step.');
  return lines.join('\n');
}
