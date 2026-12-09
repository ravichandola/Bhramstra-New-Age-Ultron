import { describe, expect, it } from 'vitest';
import { isStableId, looksGenerated } from '../locatorUtils';

describe('generated ids', () => {
  it('rejects ids that carry a random token or a library prefix', () => {
    for (const id of ['btn-83fj2', 'Button_root__a8Fj2', 'css-1x2y3z', 'sc-bdVaJa', 'headlessui-menu-button-3', 'react-select-5-input', 'mat-input-0', ':r1:', 'item-48213', 'x9k2']) {
      expect(isStableId(id), id).toBe(false);
    }
  });

  it('keeps ids a person wrote', () => {
    for (const id of ['save', 'checkout-form', 'step-2', 'item12', 'h1', 'login_btn', 'nav-main', 'col3']) {
      expect(isStableId(id), id).toBe(true);
    }
  });

  it('flags only segments that switch between letters and digits more than once', () => {
    expect(looksGenerated('83fj2')).toBe(true);
    expect(looksGenerated('item12')).toBe(false);
    expect(looksGenerated('abc')).toBe(false);
  });
});
