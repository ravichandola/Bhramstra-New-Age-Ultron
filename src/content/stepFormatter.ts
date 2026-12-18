import { typedPreview } from '../shared/typedValue';
import { editingHost } from './editable';
import { sanitizeDiagnosticText } from '../shared/sanitize';

export type ElementCategory =
  | 'suggestion'
  | 'searchbox'
  | 'checkbox'
  | 'radio'
  | 'dropdown'
  | 'textbox'
  | 'menuitem'
  | 'menu'
  | 'tab'
  | 'button'
  | 'link'
  | 'element';

export interface FormattedStep {
  elementType: string;
  label: string;
  result: string;
  inputValue?: string;
}

const CATEGORY_DISPLAY_NAME: Record<ElementCategory, string> = {
  suggestion: 'suggestion',
  searchbox: 'search box',
  checkbox: 'checkbox',
  radio: 'radio',
  dropdown: 'dropdown',
  textbox: 'text box',
  menuitem: 'menu item',
  menu: 'menu',
  tab: 'tab',
  button: 'button',
  link: 'link',
  element: 'element',
};

function truncateLabel(text: string, maxLen = 56): string {
  const clean = sanitizeDiagnosticText(text.replace(/\s+/g, ' ').trim());
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function isSuggestionElement(el: Element): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return false;
  }
  return Boolean(
    el.closest(
      '[role="option"], [role="listbox"], .s-suggestion, [data-component-type="s-suggestion"], .autocomplete-suggestion, [data-testid*="suggestion"]'
    )
  );
}

function isSearchBoxElement(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    return el.getAttribute('role') === 'searchbox';
  }
  if (el instanceof HTMLInputElement && el.type === 'search') return true;
  const role = el.getAttribute('role');
  if (role === 'searchbox' || role === 'combobox') return true;
  if (el.hasAttribute('aria-autocomplete')) return true;
  if (el.closest('[role="search"], form[action*="/s"], form[action*="search"]')) {
    return true;
  }
  const hints = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''} ${el.name ?? ''} ${el.id ?? ''}`;
  return /\bsearch\b/i.test(hints);
}

export function classifyElement(el: Element): ElementCategory {
  if (isSuggestionElement(el)) return 'suggestion';
  if (isSearchBoxElement(el)) return 'searchbox';

  const role = el.getAttribute('role');
  if (
    (el instanceof HTMLInputElement && el.type === 'checkbox') ||
    role === 'checkbox' ||
    role === 'switch'
  ) {
    return 'checkbox';
  }
  if ((el instanceof HTMLInputElement && el.type === 'radio') || role === 'radio') {
    return 'radio';
  }
  if (
    el instanceof HTMLButtonElement ||
    (el instanceof HTMLInputElement &&
      (el.type === 'submit' || el.type === 'button' || el.type === 'reset')) ||
    role === 'button' ||
    el.classList.contains('a-button') ||
    el.classList.contains('a-button-input') ||
    Boolean(el.closest('.a-button'))
  ) {
    return 'button';
  }
  if (el instanceof HTMLSelectElement || el.getAttribute('aria-haspopup') === 'listbox') {
    return 'dropdown';
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || editingHost(el) === el) {
    return 'textbox';
  }
  if (
    role === 'menuitem' ||
    role === 'menuitemcheckbox' ||
    role === 'menuitemradio' ||
    Boolean(el.closest('[role="menu"], .nav-flyout, .dropdown-menu'))
  ) {
    return 'menuitem';
  }
  if (
    el.getAttribute('aria-haspopup') === 'menu' ||
    el.getAttribute('aria-haspopup') === 'true' ||
    el.hasAttribute('data-nav-role') ||
    el.hasAttribute('data-hover-menu')
  ) {
    return 'menu';
  }
  if (role === 'tab') return 'tab';
  if (el instanceof HTMLAnchorElement || role === 'link') {
    return 'link';
  }
  return 'element';
}

function getLabelTextFromAssociatedLabel(el: Element): string {
  const id = el.getAttribute('id');
  if (id) {
    const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (label?.textContent?.trim()) {
      return label.textContent.trim();
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    const clone = wrappingLabel.cloneNode(true) as Element;
    clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
    const text = clone.textContent?.trim();
    if (text) return text;
  }
  return '';
}

function getVisibleText(el: Element): string {
  const buttonText = el.querySelector('.a-button-text');
  if (buttonText?.textContent?.trim()) {
    return buttonText.textContent.trim();
  }
  const heading = el.querySelector(
    'h1, h2, h3, h4, [data-cy="title-recipe"], .a-text-normal'
  );
  if (heading?.textContent?.trim()) {
    return heading.textContent.trim();
  }
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('script, style, noscript, .sr-only, .visually-hidden').forEach((n) => n.remove());
  return clone.textContent?.trim() ?? '';
}

export function getCleanElementLabel(el: Element, fallback = 'item'): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return truncateLabel(aria);

  // An editor's text is what the user typed, never its name: it may be private and changes with every key.
  if (editingHost(el) === el) {
    return truncateLabel(el.getAttribute('title')?.trim() || el.getAttribute('data-placeholder')?.trim() || 'Editor');
  }

  const parentButton = el.closest('.a-button');
  if (parentButton) {
    const innerInput = parentButton.querySelector('input[type="submit"], input[type="button"]');
    const inputAria = innerInput?.getAttribute('aria-label')?.trim();
    if (inputAria) return truncateLabel(inputAria);
    const btnText = parentButton.querySelector('.a-button-text')?.textContent?.trim();
    if (btnText) return truncateLabel(btnText);
    const inputVal = (innerInput as HTMLInputElement | null)?.value?.trim();
    if (inputVal) return truncateLabel(inputVal);
  }

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    const labelText = getLabelTextFromAssociatedLabel(el);
    if (labelText) return truncateLabel(labelText);

    const placeholder = el.getAttribute('placeholder')?.trim();
    if (placeholder) return truncateLabel(placeholder);

    if (
      el instanceof HTMLInputElement &&
      (el.type === 'submit' || el.type === 'button') &&
      el.value.trim()
    ) {
      return truncateLabel(el.value.trim());
    }
  }

  const title = el.getAttribute('title')?.trim();
  if (title) return truncateLabel(title);

  if (
    !(
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    )
  ) {
    const text = getVisibleText(el);
    if (text) return truncateLabel(text);
  }

  const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.trim();
  if (imgAlt) return truncateLabel(imgAlt);

  const nameAttr = el.getAttribute('name')?.trim();
  if (nameAttr) return truncateLabel(nameAttr);

  const idAttr = el.getAttribute('id')?.trim();
  if (idAttr) return truncateLabel(`#${idAttr}`);

  return describeUnnamed(el) ?? fallback;
}

/** A landmark or group that names where an unnamed control sits: "Hauptnavigation", "Cart". */
function surroundingName(el: Element): string | null {
  let node = el.parentElement;
  for (let depth = 0; node && depth < 6; depth += 1, node = node.parentElement) {
    const aria = node.getAttribute('aria-label')?.trim();
    if (aria) return truncateLabel(aria);
    const labelledBy = node.getAttribute('aria-labelledby');
    const text = labelledBy ? document.getElementById(labelledBy.split(/\s+/)[0]!)?.textContent?.trim() : '';
    if (text) return truncateLabel(text);
  }
  return null;
}

/**
 * Something that tells an unnamed control apart: where a link goes, or the named area it sits in. Null when there
 * is nothing; the step then says it is unnamed instead of repeating the element type as if it were its name.
 */
export function describeUnnamed(el: Element): string | null {
  const link = el.closest('a[href]');
  const href = link?.getAttribute('href')?.trim();
  if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
    try {
      const path = new URL(href, el.ownerDocument.baseURI).pathname;
      if (path && path !== '/') return truncateLabel(path);
    } catch {
      // Not a readable address: try the surrounding area.
    }
  }
  const area = surroundingName(el);
  return area ? `${area} area` : null;
}

/** "unnamed button (needs review)": the honest label when nothing names the element. */
const isUnnamed = (name: string, elementType: string) => name === elementType;
const subjectOf = (name: string, elementType: string) => (isUnnamed(name, elementType) ? `unnamed ${elementType} (needs review)` : `"${name}" ${elementType}`);

export function formatClickStep(el: Element, checkedState?: boolean): FormattedStep {
  const category = classifyElement(el);
  const elementType = CATEGORY_DISPLAY_NAME[category];
  const name = getCleanElementLabel(el, elementType);

  if (category === 'suggestion') {
    return {
      elementType,
      label: `Select "${name}" from search suggestions`,
      result: `Suggestion "${name}" selected`,
    };
  }
  if (category === 'checkbox') {
    const verb = checkedState === false ? 'Uncheck' : 'Check';
    return {
      elementType,
      label: `${verb} "${name}" checkbox`,
      result: checkedState === false ? 'Unchecked' : 'Checked',
    };
  }
  if (category === 'radio') {
    return {
      elementType,
      label: `Select "${name}" radio option`,
      result: `Selected "${name}"`,
    };
  }
  return {
    elementType,
    label: `Click on ${subjectOf(name, elementType)}`,
    result: isUnnamed(name, elementType) ? `Clicked unnamed ${elementType}` : `Clicked ${elementType} "${name}"`,
  };
}

export function formatDoubleClickStep(el: Element): FormattedStep {
  const elementType = CATEGORY_DISPLAY_NAME[classifyElement(el)];
  const name = getCleanElementLabel(el, elementType);
  return {
    elementType,
    label: `Double-click on ${subjectOf(name, elementType)}`,
    result: isUnnamed(name, elementType) ? `Double-clicked unnamed ${elementType}` : `Double-clicked ${elementType} "${name}"`,
  };
}

export function formatContextClickStep(el: Element): FormattedStep {
  const elementType = CATEGORY_DISPLAY_NAME[classifyElement(el)];
  const name = getCleanElementLabel(el, elementType);
  return {
    elementType,
    label: `Right-click on ${subjectOf(name, elementType)}`,
    result: isUnnamed(name, elementType) ? `Right-clicked unnamed ${elementType}` : `Right-clicked ${elementType} "${name}"`,
  };
}

export function formatUploadStep(el: Element, fileNames: string[]): FormattedStep {
  const name = getCleanElementLabel(el, 'file input');
  const shown = fileNames.join(', ');
  return {
    elementType: 'file',
    label: `Upload "${shown}" to "${name}" file input`,
    result: `Selected file${fileNames.length > 1 ? 's' : ''} "${shown}"`,
    inputValue: shown,
  };
}

export function formatInputStep(
  el: Element,
  rawValue: string,
  sensitive: boolean,
  paramRef: string
): FormattedStep {
  const category = classifyElement(el);
  const elementType = CATEGORY_DISPLAY_NAME[category];
  const name = getCleanElementLabel(el, elementType);

  if (sensitive) {
    return {
      elementType,
      label: `Enter ${paramRef} in "${name}" ${elementType}`,
      result: `Masked value → ${paramRef}`,
    };
  }

  const preview = typedPreview(rawValue);
  return {
    elementType,
    label: `Enter "${preview}" in "${name}" ${elementType}`,
    result: `Entered "${preview}"`,
    // The label is shortened for reading; the value is what the replay types, so it is kept whole.
    inputValue: rawValue,
  };
}

export function formatSelectStep(
  el: HTMLSelectElement,
  selectedText: string
): FormattedStep {
  const name = getCleanElementLabel(el, 'dropdown');
  const optionLabel = truncateLabel(selectedText || 'option', 40);
  return {
    elementType: 'dropdown',
    label: `Select "${optionLabel}" in "${name}" dropdown`,
    result: `Selected "${optionLabel}"`,
    inputValue: optionLabel,
  };
}

export function formatHoverStep(el: Element): FormattedStep {
  const category = classifyElement(el);
  const elementType = category === 'element' || category === 'link' ? 'menu' : CATEGORY_DISPLAY_NAME[category];
  const name = getCleanElementLabel(el, elementType);
  return {
    elementType,
    label: `Hover on ${subjectOf(name, elementType)}`,
    result: isUnnamed(name, elementType) ? `Hovered unnamed ${elementType}` : `Hovered ${elementType} "${name}"`,
  };
}

export function formatKeyStep(el: Element, key: string): FormattedStep {
  const category = classifyElement(el);
  const elementType = CATEGORY_DISPLAY_NAME[category];
  const name = getCleanElementLabel(el, elementType);
  return {
    elementType,
    label: `Press ${key} in "${name}" ${elementType}`,
    result: `Pressed ${key}`,
  };
}

/**
 * The key to record for a keydown, in Playwright's `press()` syntax, or null when replay does not need it.
 * Enter and Escape always count. Arrow keys count inside widgets that move a selection with them (combobox,
 * listbox, menu, slider, grid, tabs). A Ctrl/Cmd/Alt shortcut counts unless it is plain text editing (copy,
 * paste, cut, select all, undo, redo) in a field, whose result the recorded value already holds. Ctrl and
 * Cmd become `ControlOrMeta`, so a shortcut recorded on a Mac replays on Linux and Windows too.
 */
export function shortcutFor(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'>,
  target: Element
): string | null {
  if (e.repeat) return null;
  const { key } = e;
  if (['Control', 'Meta', 'Alt', 'Shift', 'CapsLock', 'Dead', 'Unidentified', 'Process'].includes(key)) return null;
  const modifiers = [
    ...(e.ctrlKey && e.metaKey ? ['Control', 'Meta'] : e.ctrlKey || e.metaKey ? ['ControlOrMeta'] : []),
    ...(e.altKey ? ['Alt'] : []),
  ];
  if (modifiers.length === 0) {
    if (key === 'Enter' || key === 'Escape') return key;
    if (/^Arrow(Up|Down|Left|Right)$/.test(key) && target.closest('[role="combobox"], [aria-autocomplete], [role="listbox"], [role="menu"], [role="menubar"], [role="menuitem"], [role="option"], [role="slider"], [role="grid"], [role="tablist"], [role="tab"], [role="tree"], input[list]')) return key;
    return null;
  }
  const editable = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
  if (editable && e.key.length === 1 && /^[acvxzy]$/i.test(e.key) && !e.altKey) return null;
  // Letters and digits by their key, a few named keys; anything else (layout-specific symbols) is not replayable.
  const name = /^[a-z0-9]$/i.test(key) ? key.toUpperCase() : /^(Enter|Escape|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|F\d{1,2}|Space| )$/.test(key) ? (key === ' ' ? 'Space' : key) : null;
  if (!name) return null;
  return [...modifiers, ...(e.shiftKey ? ['Shift'] : []), name].join('+');
}

export function formatDragStep(source: Element, target: Element): FormattedStep & { targetName: string } {
  const elementType = CATEGORY_DISPLAY_NAME[classifyElement(source)];
  const name = getCleanElementLabel(source, elementType);
  const targetName = getCleanElementLabel(target, CATEGORY_DISPLAY_NAME[classifyElement(target)]);
  return {
    elementType,
    label: `Drag "${name}" ${elementType} to "${targetName}"`,
    result: `Dropped on "${targetName}"`,
    targetName,
  };
}

export function applyFrameContext(
  step: FormattedStep,
  frameLabel?: string
): FormattedStep {
  const trimmed = frameLabel?.trim();
  if (!trimmed) return step;
  const suffix =
    trimmed.toLowerCase() === 'iframe'
      ? ' (in iframe)'
      : ` (in iframe: ${trimmed})`;
  return {
    ...step,
    label: `${step.label}${suffix}`,
  };
}
