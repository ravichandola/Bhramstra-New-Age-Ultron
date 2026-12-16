import { composedParent, deepQueryAll } from '../../shared/deepDom';
import { classifyRisk } from '../safety';
import { type AgentSecrets, type ObservedElement, type PageObservation, SECRET_PLACEHOLDERS } from '../types';
import { registerElement, resetRegistry } from './registry';

const INTERACTIVE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], ' +
  '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], ' +
  '[role="menuitem"], [role="option"], [role="combobox"], [onclick]';

const MAX_NAME = 80;
const MAX_VALUE = 60;
const MAX_MESSAGE = 200;
const MAX_CONTEXT = 70;
const MAX_CONTENT_ITEMS = 18;

const HEADING_IN_CARD = 'h1, h2, h3, h4, h5, [role="heading"], [id="video-title"], [id="title"], [class*="title" i]';
const READABLE =
  'h1, h2, h3, h4, h5, h6, [role="heading"], figcaption, caption, legend, dt, th, label, time, strong, ' +
  'p, li, td, [id*="title" i], [class*="title" i], [class*="price" i], [class*="name" i]';

export interface ObserveOptions {
  maxElements?: number;
  secrets?: AgentSecrets;
  /** Skip layout checks (jsdom has no layout). Real pages always check. */
  checkLayout?: boolean;
}

const isTag = <K extends keyof HTMLElementTagNameMap>(el: Element, tag: K): el is HTMLElementTagNameMap[K] => el.localName === tag;

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function isVisible(el: Element, checkLayout = true): boolean {
  for (let node: Element | null = el; node; node = composedParent(node)) {
    const win = node.ownerDocument.defaultView;
    if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false;
    const style = win?.getComputedStyle(node);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
  }
  if (!checkLayout) return true;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function labelFor(el: Element): string {
  // Ids are looked up where the element lives: its shadow root or its document.
  const doc = el.getRootNode() as Document | ShadowRoot;
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (text.trim()) return text;
  }
  const id = el.getAttribute('id');
  if (id) {
    const explicit = Array.from(doc.querySelectorAll('label')).find((l) => l.htmlFor === id);
    if (explicit?.textContent?.trim()) return explicit.textContent;
  }
  const wrapping = el.closest('label');
  if (wrapping?.textContent?.trim()) return wrapping.textContent;
  if (isTag(el, 'input') && ['button', 'submit', 'reset'].includes(el.type) && el.value) return el.value;
  const alt = el.getAttribute('alt') ?? el.querySelector('img[alt]')?.getAttribute('alt');
  const inner = el.textContent?.trim();
  return inner || alt || el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('name') || '';
}

function roleOf(el: Element): string {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  if (isTag(el, 'a')) return 'link';
  if (isTag(el, 'button')) return 'button';
  if (isTag(el, 'select')) return 'select';
  if (isTag(el, 'textarea')) return 'textbox';
  if (isTag(el, 'input')) {
    if (['checkbox', 'radio'].includes(el.type)) return el.type;
    if (['button', 'submit', 'reset'].includes(el.type)) return 'button';
    return 'textbox';
  }
  return el.tagName.toLowerCase();
}

/** The model must never see a password, nor a value that was typed from a credential placeholder. */
function safeValue(el: HTMLInputElement | HTMLTextAreaElement, secrets?: AgentSecrets): string | undefined {
  if (!el.value) return undefined;
  if (isTag(el, 'input') && el.type === 'password') return '••••';
  if (secrets?.password && el.value === secrets.password) return SECRET_PLACEHOLDERS.password;
  if (secrets?.username && el.value === secrets.username) return SECRET_PLACEHOLDERS.username;
  return clip(el.value, MAX_VALUE);
}

function describe(el: Element, id: number, secrets?: AgentSecrets): ObservedElement {
  const info: ObservedElement = {
    id,
    tag: el.tagName.toLowerCase(),
    role: roleOf(el),
    name: clip(labelFor(el), MAX_NAME),
  };

  if (isTag(el, 'input')) {
    info.type = el.type;
    if (el.type === 'checkbox' || el.type === 'radio') info.checked = el.checked;
  }
  if (isTag(el, 'input') || isTag(el, 'textarea')) {
    const value = safeValue(el, secrets);
    if (value) info.value = value;
    if (el.placeholder) info.placeholder = clip(el.placeholder, MAX_NAME);
  }
  if (isTag(el, 'select')) {
    info.options = Array.from(el.options).slice(0, 12).map((o) => clip(o.label || o.value, 40));
    const chosen = el.selectedOptions[0];
    if (chosen) info.value = clip(chosen.label || chosen.value, 40);
  }
  if (isTag(el, 'a') && el.getAttribute('href')) info.href = clip(el.href, 120);

  const control = el as HTMLInputElement;
  if (control.disabled || el.getAttribute('aria-disabled') === 'true') info.disabled = true;
  if (control.required || el.getAttribute('aria-required') === 'true') info.required = true;
  if (
    (isTag(el, 'input') || isTag(el, 'select') || isTag(el, 'textarea')) &&
    el.willValidate &&
    !el.validity.valid &&
    el.validationMessage
  ) {
    info.invalid = clip(el.validationMessage, MAX_MESSAGE);
  } else if (el.getAttribute('aria-invalid') === 'true') {
    info.invalid = 'marked invalid';
  }

  if (['button', 'link', 'menuitem', 'tab'].includes(info.role) || (isTag(el, 'input') && el.type === 'submit')) {
    const risky = classifyRisk(info.name);
    if (risky) info.risky = risky;
  }
  return info;
}

/**
 * What a person would call the thing this control belongs to: the title of its card or row. "Play" on its own is
 * ambiguous; "Play" inside "Intro to Rust" is not. Looks at a few ancestors, stops at the first readable title.
 */
function contextOf(el: Element, name: string): string | undefined {
  // A field already has its own label; naming its section too only adds noise.
  if (isTag(el, 'input') || isTag(el, 'textarea') || isTag(el, 'select')) return undefined;
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
    if (node === el.ownerDocument.body || node.matches('main, form, nav, header, footer, [role="main"]')) break;
    const titles = new Set<string>();
    for (const heading of Array.from(node.querySelectorAll(HEADING_IN_CARD)).slice(0, 12)) {
      if (heading === el || heading.contains(el) || el.contains(heading)) continue;
      const text = clip(heading.textContent ?? '', MAX_CONTEXT);
      if (text.length >= 3 && text.toLowerCase() !== name.toLowerCase()) titles.add(text);
    }
    // Exactly one title means this box is a single card. Several means we climbed into a list: do not guess.
    if (titles.size === 1) return [...titles][0];
    if (titles.size > 1) return undefined;
  }
  return undefined;
}

/** Visible, non-control text in reading order: the facts a tester compares against what they expect. */
function collectContent(doc: Document, skip: Set<string>, checkLayout: boolean): string[] {
  const win = doc.defaultView;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const node of deepQueryAll(doc, READABLE)) {
    if (out.length >= MAX_CONTENT_ITEMS) break;
    // Only the innermost block, so a card does not repeat the text of its own title.
    if (node.querySelector(READABLE)) continue;
    if (node.closest('script, style, noscript, [role="alert"], [role="status"]')) continue;
    if (!isVisible(node, checkLayout)) continue;
    if (checkLayout && win) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > win.innerHeight * 1.5) continue;
    }
    const text = clip(node.textContent ?? '', 110);
    const key = text.toLowerCase();
    if (text.length < 3 || seen.has(key) || skip.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function collectMessages(doc: Document): string[] {
  const nodes = deepQueryAll(doc, '[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"]');
  const seen = new Set<string>();
  for (const node of Array.from(nodes)) {
    if (!isVisible(node, false)) continue;
    const text = clip(node.textContent ?? '', MAX_MESSAGE);
    if (text) seen.add(text);
    if (seen.size >= 8) break;
  }
  return [...seen];
}

/** A compact, numbered picture of what a user can see and use right now. */
export function observePage(doc: Document, options: ObserveOptions = {}): PageObservation {
  const { maxElements = 60, secrets, checkLayout = true } = options;
  resetRegistry();

  const elements: ObservedElement[] = [];
  let truncated = false;
  for (const el of deepQueryAll(doc, INTERACTIVE)) {
    if (!isVisible(el, checkLayout)) continue;
    // A link wrapping a button (or the reverse) would be listed twice; keep the innermost control.
    if (el.parentElement?.closest(INTERACTIVE) && el.matches('a[href]') && el.querySelector('button, input')) continue;
    if (elements.length >= maxElements) {
      truncated = true;
      break;
    }
    const id = elements.length + 1;
    registerElement(id, el);
    const info = describe(el, id, secrets);
    const context = contextOf(el, info.name);
    if (context) info.context = context;
    elements.push(info);
  }

  const headings = deepQueryAll(doc, 'h1, h2, h3')
    .filter((h) => isVisible(h, checkLayout))
    .slice(0, 8)
    .map((h) => clip(h.textContent ?? '', MAX_NAME))
    .filter(Boolean);

  return {
    url: doc.location?.href ?? '',
    title: doc.title,
    elements,
    headings,
    messages: collectMessages(doc),
    content: collectContent(doc, new Set(elements.map((e) => e.name.toLowerCase())), checkLayout),
    textExcerpt: clip(doc.body?.innerText || doc.body?.textContent || '', 400),
    truncated,
  };
}
