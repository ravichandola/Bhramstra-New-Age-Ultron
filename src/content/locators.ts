import type { ActionTarget, LocatorCandidate } from '../shared/types';
import {
  buildUniqueCssPath,
  getAccessibleName,
  getImplicitRole,
  isStableId,
  sanitizeDiagnosticText,
} from './locatorUtils';

export function resolveTarget(el: Element): ActionTarget {
  const candidates: LocatorCandidate[] = [];

  // 1. data-testid
  const testId = el.getAttribute('data-testid');
  if (testId) {
    const count = document.querySelectorAll(`[data-testid="${CSS.escape(testId)}"]`).length;
    candidates.push({
      strategy: 'testId',
      value: testId,
      unique: count === 1,
    });
  }

  // 2. role + accessible name
  const role = getImplicitRole(el);
  const name = getAccessibleName(el);
  if (role && name) {
    const tag = el.tagName.toLowerCase();
    const matching = Array.from(el.ownerDocument.querySelectorAll('*')).filter(
      (node) => getImplicitRole(node) === role && getAccessibleName(node) === name
    );
    candidates.push({
      strategy: 'role',
      value: `${role}[name="${name}"]`,
      unique: matching.length === 1,
    });
  }

  // 3. label
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label?.textContent) {
        candidates.push({
          strategy: 'label',
          value: sanitizeDiagnosticText(label.textContent.trim()),
          unique: document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1,
        });
      }
    }
  }

  // 4. Placeholder (for inputs/textareas)
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const placeholder = el.getAttribute('placeholder')?.trim();
    if (placeholder) {
      const count = document.querySelectorAll(
        `[placeholder="${CSS.escape(placeholder)}"]`
      ).length;
      candidates.push({
        strategy: 'placeholder',
        value: sanitizeDiagnosticText(placeholder),
        unique: count === 1,
      });
    }
  }

  // 5. Visible text (for non-input clickable elements with concise text)
  if (
    !(el instanceof HTMLInputElement) &&
    !(el instanceof HTMLTextAreaElement) &&
    !(el instanceof HTMLSelectElement)
  ) {
    const rawText = el.textContent?.trim() ?? '';
    if (rawText.length > 0 && rawText.length <= 60) {
      const tag = el.tagName.toLowerCase();
      const matches = Array.from(el.ownerDocument.querySelectorAll('*')).filter(
        (node) => (node.textContent?.trim() ?? '') === rawText
      );
      candidates.push({
        strategy: 'text',
        value: sanitizeDiagnosticText(rawText),
        unique: matches.length === 1,
      });
    }
  }

  // 6. Scoped row selector (e.g. [data-row-id="ORD-100"] button)
  const row = el.closest('[data-row-id], tr, [role="row"]');
  if (row) {
    const rowId = row.getAttribute('data-row-id');
    if (rowId && name) {
      const scopedMatches = Array.from(
        document.querySelectorAll(
          `[data-row-id="${CSS.escape(rowId)}"] ${el.tagName.toLowerCase()}`
        )
      ).filter((node) => getAccessibleName(node) === name);
      candidates.push({
        strategy: 'scoped',
        value: `[data-row-id="${rowId}"] >> ${role ?? el.tagName.toLowerCase()}[name="${name}"]`,
        unique: scopedMatches.length === 1,
        rowContext: rowId,
      });
    }
  }

  // 7. Unique CSS selector fallback (id, name, href, or short unique path)
  if (!candidates.some((c) => c.unique)) {
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute('id');
    if (id && isStableId(id) && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1) {
      candidates.push({ strategy: 'css', value: `#${CSS.escape(id)}`, unique: true });
    } else {
      const nameAttr = el.getAttribute('name');
      const nameSelector = nameAttr ? `${tag}[name="${CSS.escape(nameAttr)}"]` : null;
      if (nameSelector && document.querySelectorAll(nameSelector).length === 1) {
        candidates.push({ strategy: 'css', value: nameSelector, unique: true });
      } else {
        const href = tag === 'a' ? el.getAttribute('href') : null;
        const hrefSelector =
          href && !href.startsWith('#') && !href.startsWith('javascript:')
            ? `a[href="${CSS.escape(href)}"]`
            : null;
        if (hrefSelector && document.querySelectorAll(hrefSelector).length === 1) {
          candidates.push({ strategy: 'css', value: hrefSelector, unique: true });
        } else {
          const cssPath = buildUniqueCssPath(el);
          if (cssPath) {
            candidates.push({
              strategy: 'css',
              value: cssPath,
              unique: document.querySelectorAll(cssPath).length === 1,
            });
          }
        }
      }
    }
  }

  const hasUnique = candidates.some((c) => c.unique);
  return {
    candidates,
    ambiguous: !hasUnique,
    needsReview: !hasUnique,
  };
}
