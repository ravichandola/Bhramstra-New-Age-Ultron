import type { ActionItem } from '../types/session';
import { fieldNameOf } from './classify';

/**
 * Test cases shared before values became variables still carry what redaction left in place of a value: a
 * placeholder, or the cut preview of long text. Typing that into the app would be a wrong test. Pure.
 */

const PLACEHOLDER_VALUE = /\[(personal data|email|phone|card number|id number|token|redacted|redacted-credential|redacted-url|credentials)\]|^\(hidden\)$/;

export function isRemovedValue(value: string): boolean {
  // A preview is 40 characters at most and ends in an ellipsis; a space before the cut can shorten it a little.
  return PLACEHOLDER_VALUE.test(value) || (value.endsWith('…') && value.length >= 38 && value.length <= 40);
}

/** The environment variable a run sets for such a value, named after the field so every spec agrees on it. */
export function removedInput(
  action: Pick<ActionItem, 'kind' | 'label' | 'step' | 'elementType' | 'inputValue' | 'dataRef' | 'exactValue'>
): { name: string; field: string } | undefined {
  if (action.kind !== 'input' || action.dataRef || action.exactValue || ['file', 'checkbox'].includes(action.elementType ?? '')) return undefined;
  if (!action.inputValue || !isRemovedValue(action.inputValue)) return undefined;
  const field = fieldNameOf(action.label).replace(/\s+/g, ' ').trim() || `Step ${action.step}`;
  const suffix = field.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return { name: `TEST_REMOVED_${suffix || `STEP_${action.step}`}`, field };
}
