import type { AgentAction, AgentSecrets, ObservedElement, PageObservation } from './types';
import { SECRET_PLACEHOLDERS } from './types';

const ROLE_WORD: Record<string, string> = {
  link: 'link',
  button: 'button',
  tab: 'tab',
  menuitem: 'menu item',
  checkbox: 'checkbox',
  radio: 'radio button',
  switch: 'switch',
  option: 'option',
  combobox: 'dropdown',
  select: 'dropdown',
  textbox: 'field',
};

const q = (text: string) => `"${text}"`;

/** How a person would name a control: its words, its kind, and what it belongs to. */
export function controlPhrase(el: ObservedElement | undefined, fallbackId: number | null): string {
  if (!el) return fallbackId === null ? 'the page' : `control ${fallbackId}`;
  const kind = ROLE_WORD[el.role] ?? 'control';
  const name = el.name || el.placeholder || '';
  const base = name ? `the ${q(name)} ${kind}` : `an unnamed ${kind}`;
  return el.context ? `${base} in ${q(el.context)}` : base;
}

/** A plain-English test step. Never contains a credential: typed secrets become "the username" / "the password". */
export function humanStep(action: AgentAction, el: ObservedElement | undefined, secrets?: AgentSecrets): string | null {
  const target = controlPhrase(el, action.id);
  const text = action.text ?? '';
  switch (action.type) {
    case 'click':
      return `Click ${target}`;
    case 'type': {
      let what = q(text.length > 60 ? `${text.slice(0, 59)}…` : text);
      if (text.includes(SECRET_PLACEHOLDERS.password) || el?.type === 'password' || (secrets?.password && text === secrets.password)) {
        what = 'the password';
      } else if (text.includes(SECRET_PLACEHOLDERS.username) || (secrets?.username && text === secrets.username)) {
        what = 'the username';
      }
      return `Enter ${what} in ${target}`;
    }
    case 'select':
      return `Select ${q(text)} in ${target}`;
    case 'press':
      return `Press ${text}${el ? ` in ${target}` : ''}`;
    case 'navigate':
      return `Open ${text}`;
    default:
      return null;
  }
}

const path = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
};

/** What a person would notice changed on screen between two looks at the page. Short, factual, secret-free. */
export function whatChanged(before: PageObservation, after: PageObservation): string[] {
  const seen: string[] = [];
  const fresh = (now: string[], was: string[]) => now.filter((m) => !was.includes(m));
  for (const m of fresh(after.messages, before.messages).slice(0, 2)) seen.push(`Message ${q(m)} is shown`);
  if (after.title && after.title !== before.title) seen.push(`Page title becomes ${q(after.title)}`);
  else if (path(after.url) !== path(before.url)) seen.push(`Page changes to ${path(after.url)}`);
  const headings = fresh(after.headings, before.headings);
  if (headings.length) seen.push(`Heading ${q(headings[0]!)} is shown`);
  if (!seen.length) {
    const content = fresh(after.content, before.content);
    if (content.length) seen.push(`${q(content[0]!)} is shown`);
  }
  return seen;
}
