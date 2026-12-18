import { matchSteps } from '../locators/engine';
import { domShadowRootOf } from '../locators/domShadowRoot';
import type { LocatorStep } from '../locators/types';
import { findTableRoot, manualTableFromRows, pickedTableFor } from '../tables/detect';
import { tableRuntime } from '../tables/runtime';
import type { TableSpec } from '../tables/types';
import { validateTableSpec } from '../tables/validate';
import type { PickedTable } from '../types/session';

/** The table picker and the table check, as the content script runs them. Panel and page talk directly; no worker state. */

const MAX_MESSAGE = 300;
const WAIT_MS = 5000;
const POLL_MS = 250;
/** The page's own highlight colour, not a hex literal, so it follows the theme of the page. */
const OUTLINE = '2px solid Highlight';

export type TablePickResult = { picked: PickedTable } | { error: string };

export interface TableCheckResponse {
  status: 'pass' | 'fail';
  actualValue: string;
  evaluationResult: 'Passed' | 'Failed';
  observedResult: string;
  evaluatedAt: number;
}

interface PickerOptions {
  manual?: boolean;
  documentId: string;
  onDone: (result: TablePickResult) => void;
  doc?: Document;
}

/**
 * Starts picking: hover shows the table about to be chosen, a click chooses it, Escape cancels. Manual mode asks for
 * a click in the header row and then one in a data row. Returns a function that stops the picker.
 */
export function startTablePicker({ manual = false, documentId, onDone, doc = document }: PickerOptions): () => void {
  // On the window, in the capture phase: the recorder listens on the document and must not see these clicks.
  const win: Window = doc.defaultView ?? window;
  let marked: HTMLElement | null = null;
  let markedOutline = '';
  let markedOffset = '';
  let header: Element | null = null;

  const unmark = () => {
    if (!marked) return;
    marked.style.outline = markedOutline;
    marked.style.outlineOffset = markedOffset;
    marked = null;
  };
  const mark = (el: Element | null) => {
    if (el === marked) return;
    unmark();
    if (!(el instanceof HTMLElement)) return;
    marked = el;
    markedOutline = el.style.outline;
    markedOffset = el.style.outlineOffset;
    el.style.outline = OUTLINE;
    el.style.outlineOffset = '-2px';
  };
  const stop = () => {
    unmark();
    win.removeEventListener('mouseover', onOver, true);
    win.removeEventListener('click', onClick, true);
    win.removeEventListener('keydown', onKey, true);
  };
  const finish = (result: TablePickResult) => {
    stop();
    onDone(result);
  };

  const targetOf = (e: Event): Element | null => {
    const raw = e.composedPath()[0] ?? e.target;
    return raw instanceof Element ? raw : null;
  };
  function onOver(e: Event) {
    const el = targetOf(e);
    if (!el) return;
    mark(manual ? el : findTableRoot(el)?.root ?? null);
  }
  function onKey(e: Event) {
    if ((e as KeyboardEvent).key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    finish({ error: 'Table picking was cancelled.' });
  }
  function onClick(e: Event) {
    const el = targetOf(e);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    if (manual) {
      if (!header) {
        header = el;
        return;
      }
      const found = manualTableFromRows(header, el);
      if (!found) return finish({ error: "Couldn't read a table from those two rows. Pick a header cell, then a cell in a data row." });
      return finish({ picked: pickedTableFor(found.root, el, found.source, { layout: found.layout, documentId }) });
    }
    const found = findTableRoot(el);
    if (!found) return finish({ error: "Couldn't read a table here. Use Pick header and a row." });
    finish({ picked: pickedTableFor(found.root, el, found.source, { layout: found.layout, documentId }) });
  }

  win.addEventListener('mouseover', onOver, true);
  win.addEventListener('click', onClick, true);
  win.addEventListener('keydown', onKey, true);
  return stop;
}

/** The table a check is about: the recorded locator steps, else the selector. A root that is not one element is an error. */
export function resolveTableRoot(
  target: { selector?: string; steps?: LocatorStep[] },
  doc: Document = document,
): { root: Element } | { error: string } {
  let found: Element[] = [];
  try {
    if (target.steps && target.steps.length > 0) found = matchSteps(target.steps, doc, domShadowRootOf);
    else if (target.selector) found = Array.from(doc.querySelectorAll(target.selector));
  } catch {
    found = [];
  }
  if (found.length === 0) return { error: 'Table not found' };
  if (found.length > 1) return { error: `The table locator matched ${found.length} elements` };
  return { root: found[0]! };
}

const respond = (status: 'pass' | 'fail', message: string): TableCheckResponse => {
  const text = message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE - 1)}…` : message;
  return { status, actualValue: text, evaluationResult: status === 'pass' ? 'Passed' : 'Failed', observedResult: text, evaluatedAt: Date.now() };
};

/**
 * Runs one table check with `runAsync`, so a virtualised grid is scrolled to find a row off the screen, as in an
 * exported spec. A table still loading ("pending") is looked at again for about five seconds, then the
 * runtime's own message is the failure.
 */
export async function evaluateTableCheck(
  input: { table?: unknown; selector?: string; steps?: LocatorStep[] },
  options: { doc?: Document; waitMs?: number; pollMs?: number } = {},
): Promise<TableCheckResponse> {
  const problems = validateTableSpec(input.table);
  if (problems.length > 0) return respond('fail', `This table check cannot run: ${problems[0]}`);
  const spec = input.table as TableSpec;
  const doc = options.doc ?? document;
  const waitMs = options.waitMs ?? WAIT_MS;
  const pollMs = options.pollMs ?? POLL_MS;
  const runtime = tableRuntime();
  const deadline = Date.now() + waitMs;
  for (;;) {
    // A check that finds its table by columns searches the whole page; the runtime picks the table.
    const found = spec.locate === 'columns' ? { root: doc.body ?? doc.documentElement } : resolveTableRoot(input, doc);
    if ('error' in found) return respond('fail', found.error);
    const result = await runtime.runAsync(found.root, spec);
    if (result.status === 'pass') return respond('pass', result.message);
    if (result.status === 'fail' || Date.now() >= deadline) return respond('fail', result.message);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
