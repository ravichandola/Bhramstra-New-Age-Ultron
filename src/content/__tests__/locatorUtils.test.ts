import { describe, expect, it } from 'vitest';
import { hasRecordNumber, isStableId, looksGenerated } from '../locatorUtils';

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

describe('hasRecordNumber', () => {
  it.each(['Plan 2025', 'Copyright 2025', 'Class of 2030', 'Save 1999', 'Since 1900 - 2099', '2025', 'Step 12 of 345', 'Room 101', 'Hits of the 1990s', "The 2020's", 'Season 2025th', 'Año 2025'])('reads %j as a name', (text) => {
    expect(hasRecordNumber(text)).toBe(false);
  });

  it.each(['Order 1987', 'Order #2048', 'order: 2001', 'Invoice 1999', 'Ticket-2001', 'Ref. 2024', 'Case #1900', 'Item 2050x', 'ID 2025', 'Order 20251', 'Ticket A12345', 'FY2025', 'v2025', '1987abc', '2025sx', 'Plan 2100', 'Plan 1899', 'A 12345 B', 'Plan #2025', '#2025', 'Order_2025', 'Order-2025', 'Заказ2025', '1987é'])('reads %j as a record number', (text) => {
    expect(hasRecordNumber(text)).toBe(true);
  });

  it('checks every number, not the first', () => {
    expect(hasRecordNumber('Plan 2025 for order 1987')).toBe(true);
    expect(hasRecordNumber('Plan 2025 and Plan 2026')).toBe(false);
  });

  it('looks only a few words back for a record word', () => {
    expect(hasRecordNumber('Order' + ' '.repeat(60) + '2025')).toBe(false);
    expect(hasRecordNumber('Order' + ' '.repeat(10) + '2025')).toBe(true);
  });

  it('stays fast on a long text with many years', () => {
    const started = performance.now();
    expect(hasRecordNumber(' 2025'.repeat(20000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('does not take a word that ends like a marker for one', () => {
    expect(hasRecordNumber('Valid 2025')).toBe(false);
    expect(hasRecordNumber('Recorder 2025')).toBe(false);
  });

  it('accepts the boundary years, and nothing beside them', () => {
    expect(hasRecordNumber('Year 1900')).toBe(false);
    expect(hasRecordNumber('Year 2099')).toBe(false);
    expect(hasRecordNumber('Year 1899')).toBe(true);
    expect(hasRecordNumber('Year 2100')).toBe(true);
  });
});
