import { classifyRisk, isInScope } from '../safety';
import { type ActionResult, type AgentAction, type AgentSecrets, SECRET_PLACEHOLDERS } from '../types';
import { lookupElement } from './registry';

export interface ActContext {
  scopeOrigin: string;
  extraOrigins?: readonly string[];
  secrets?: AgentSecrets;
  approvedRiskyIds?: ReadonlySet<number>;
  win?: Window;
}

const isTag = <K extends keyof HTMLElementTagNameMap>(el: Element, tag: K): el is HTMLElementTagNameMap[K] => el.localName === tag;

const result = (status: ActResultStatus, message: string): ActionResult => ({
  ok: status === 'done' || status === 'noop',
  status,
  message,
});
type ActResultStatus = ActionResult['status'];

function accessibleName(el: Element): string {
  return (
    el.getAttribute('aria-label') ||
    (el as HTMLInputElement).value ||
    el.textContent ||
    el.getAttribute('title') ||
    ''
  ).trim();
}

/** Swaps {{username}} / {{password}} for the real values. Only the page ever holds the result. */
export function fillSecrets(text: string, secrets?: AgentSecrets): string {
  let out = text;
  if (secrets?.username !== undefined) out = out.split(SECRET_PLACEHOLDERS.username).join(secrets.username);
  if (secrets?.password !== undefined) out = out.split(SECRET_PLACEHOLDERS.password).join(secrets.password);
  return out;
}

function fire(el: Element, type: string, init: EventInit = {}): void {
  el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

/** React and friends track the value through the native setter, so a plain `el.value =` is invisible to them. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  // The setter of the element's own window: a field in a frame has another one.
  const view = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const proto = isTag(el, 'textarea') ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function doClick(el: Element, ctx: ActContext, id: number): ActionResult {
  const name = accessibleName(el);
  const risky = classifyRisk(name);
  if (risky && !ctx.approvedRiskyIds?.has(id)) {
    return result('blocked-risky', `"${name.slice(0, 40)}" ${risky}. Needs the tester's approval, skipped.`);
  }
  const anchor = el.closest('a[href]');
  if (anchor && !isInScope(anchor.getAttribute('href') ?? '', ctx.scopeOrigin, el.ownerDocument.location?.href, ctx.extraOrigins)) {
    return result('blocked-scope', `"${name.slice(0, 40)}" leaves the site under test, not followed.`);
  }
  el.scrollIntoView?.({ block: 'center' });
  fire(el, 'mouseover');
  fire(el, 'mousedown');
  fire(el, 'mouseup');
  (el as HTMLElement).click();
  return result('done', `Clicked "${name.slice(0, 40)}".`);
}

function doType(el: Element, action: AgentAction, ctx: ActContext): ActionResult {
  const raw = action.text ?? '';
  const text = fillSecrets(raw, ctx.secrets);
  if (isTag(el, 'input') || isTag(el, 'textarea')) {
    if (isTag(el, 'input') && ['checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type)) {
      return result('failed', `This ${el.type} control cannot be typed into. Use click.`);
    }
    if (el.disabled || el.readOnly) return result('failed', 'This field is disabled or read-only.');
    el.focus();
    setNativeValue(el, text);
    fire(el, 'input');
    fire(el, 'change');
    el.blur();
    return result('done', `Typed "${raw.slice(0, 40)}" into the field.`);
  }
  const editor = el as HTMLElement;
  if (editor.isContentEditable) {
    editor.focus();
    editor.textContent = text;
    fire(editor, 'input');
    editor.blur();
    return result('done', `Typed "${raw.slice(0, 40)}" into the editor.`);
  }
  return result('failed', 'This element is not a text field.');
}

function doSelect(el: Element, action: AgentAction): ActionResult {
  if (!(isTag(el, 'select'))) return result('failed', 'This element is not a dropdown.');
  const wanted = (action.text ?? '').trim().toLowerCase();
  const option = Array.from(el.options).find(
    (o) => o.value.toLowerCase() === wanted || (o.label || o.text).trim().toLowerCase() === wanted
  );
  if (!option) return result('failed', `No option "${(action.text ?? '').slice(0, 40)}". Available: ${Array.from(el.options).slice(0, 8).map((o) => o.label || o.value).join(', ')}.`);
  el.value = option.value;
  fire(el, 'input');
  fire(el, 'change');
  return result('done', `Selected "${(option.label || option.value).slice(0, 40)}".`);
}

function doPress(doc: Document, el: Element | undefined, action: AgentAction): ActionResult {
  const key = (action.text ?? '').trim();
  if (!key) return result('failed', 'No key given.');
  const target = el ?? doc.activeElement ?? doc.body;
  const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
  const allowed = target.dispatchEvent(down);
  target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true, composed: true }));
  // A synthetic Enter does not submit forms on its own, so do what the browser would do.
  if (key === 'Enter' && allowed && isTag(target, 'input') && target.form) {
    target.form.requestSubmit?.();
  }
  return result('done', `Pressed ${key}.`);
}

function doScroll(win: Window, action: AgentAction): ActionResult {
  const dir = (action.text ?? 'down').toLowerCase();
  const page = Math.max(200, Math.round(win.innerHeight * 0.8));
  if (dir === 'up') win.scrollBy(0, -page);
  else if (dir === 'top') win.scrollTo(0, 0);
  else if (dir === 'bottom') win.scrollTo(0, win.document.documentElement.scrollHeight);
  else win.scrollBy(0, page);
  return result('done', `Scrolled ${dir}.`);
}

/** Runs one page-level action. Never throws: the loop needs a result to show the model either way. */
export async function performAction(doc: Document, action: AgentAction, ctx: ActContext): Promise<ActionResult> {
  const win = ctx.win ?? doc.defaultView;
  try {
    switch (action.type) {
      case 'wait':
      case 'report_bug':
      case 'done':
        return result('noop', 'Handled by the agent, nothing to do on the page.');

      case 'navigate': {
        const target = (action.text ?? '').trim();
        if (!isInScope(target, ctx.scopeOrigin, doc.location?.href, ctx.extraOrigins)) {
          return result('blocked-scope', `"${target.slice(0, 60)}" is outside the site under test, not opened.`);
        }
        const url = new URL(target, doc.location?.href).href;
        // Leave the page after this response is sent, or the reply is lost when the page unloads.
        win?.setTimeout(() => win.location.assign(url), 0);
        return result('done', `Opening ${url.slice(0, 80)}.`);
      }

      case 'scroll':
        return win ? doScroll(win, action) : result('failed', 'No window to scroll.');

      case 'press': {
        const el = action.id !== null ? lookupElement(action.id) : undefined;
        if (action.id !== null && !el) return result('not-found', 'That element is gone. Look at the page again.');
        return doPress(doc, el, action);
      }

      case 'click':
      case 'type':
      case 'select': {
        if (action.id === null) return result('failed', `${action.type} needs an element number.`);
        const el = lookupElement(action.id);
        if (!el) return result('not-found', `Element ${action.id} is gone. Look at the page again.`);
        if ((el as HTMLInputElement).disabled) return result('failed', 'That control is disabled.');
        if (action.type === 'click') return doClick(el, ctx, action.id);
        if (action.type === 'type') return doType(el, action, ctx);
        return doSelect(el, action);
      }
    }
  } catch (err) {
    return result('failed', err instanceof Error ? err.message.slice(0, 120) : 'The action failed.');
  }
}
