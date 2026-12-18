const EDITOR = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** The rich text editor `target` is in (ProseMirror, Quill, TipTap, a chat box), or null. */
export function editingHost(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof Element ? target : null;
  if (!el || el.matches('input, textarea, select')) return null;
  return el.closest<HTMLElement>(EDITOR);
}

/** The text a person sees in the editor. `innerText` keeps line breaks; jsdom only has `textContent`. */
export function editorText(el: HTMLElement): string {
  return (el.innerText ?? el.textContent ?? '').replace(/ /g, ' ').replace(/\n+$/, '');
}

/** The most typed text a step keeps: suites and submissions refuse longer values. */
export { MAX_TYPED } from '../regression/limits';
