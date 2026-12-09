import { describe, expect, it } from 'vitest';
import { findCaptures, findRelativeDates, signupValues, valueExpression, type DynamicData } from '../dynamicData';
import { buildPlaywrightSpec, navigationRoute } from '../exportService';

const RECORDED = new Date(2026, 11, 10, 15, 0).getTime(); // 10 Dec 2026, local time
const data = (unique: string[] = []): DynamicData => ({ recordedAt: RECORDED, unique: new Set(unique), uniqueVariables: new Set(), used: { date: false, unique: false } });

describe('relative dates', () => {
  it('reads ISO and day/month dates near the recording day, keeping the format', () => {
    expect(findRelativeDates('2026-12-11', RECORDED)).toMatchObject([{ days: 1, format: 'YYYY-MM-DD' }]);
    expect(findRelativeDates('Check-in 17/12/2026', RECORDED)).toMatchObject([{ text: '17/12/2026', days: 7, format: 'DD/MM/YYYY' }]);
    expect(findRelativeDates('12/17/2026', RECORDED)).toMatchObject([{ days: 7, format: 'MM/DD/YYYY' }]);
    // Ambiguous: 10 Dec (today) beats 12 Oct.
    expect(findRelativeDates('10.12.2026', RECORDED)).toMatchObject([{ days: 0, format: 'DD.MM.YYYY' }]);
    expect(findRelativeDates('5-1-2027', RECORDED)).toMatchObject([{ days: 26, format: 'D-M-YYYY' }]);
  });

  it('keeps far dates (birth dates, contracts) and impossible dates as recorded', () => {
    expect(findRelativeDates('1990-05-01', RECORDED)).toEqual([]);
    expect(findRelativeDates('2026-02-30', RECORDED)).toEqual([]);
    expect(findRelativeDates('order 2026', RECORDED)).toEqual([]);
  });

  it('builds an expression only where it is needed', () => {
    const d = data();
    expect(valueExpression('hello', d)).toBe('"hello"');
    expect(d.used).toEqual({ date: false, unique: false });
    expect(valueExpression('2026-12-10', d)).toBe('relativeDate(0, "YYYY-MM-DD")');
    expect(valueExpression('Booked for 2026-12-12 at `noon`', d)).toBe('`Booked for ${relativeDate(2, "YYYY-MM-DD")} at \\`noon\\``');
    expect(d.used.date).toBe(true);
  });
});

describe('sign-up identities', () => {
  const input = (id: string, label: string, value: string, over: any = {}): any => ({ id, kind: 'input', label: `Enter "${value}" in "${label}" field`, inputValue: value, selector: '#x', timestamp: 1, step: 1, ...over });
  const click = (label: string): any => ({ id: 'c', kind: 'click', label, selector: '#b', timestamp: 2, step: 2 });

  it('marks the email and username of a sign-up, found by route or by its submit button', () => {
    const byRoute = signupValues({ entryRoute: '/signup', testData: [] }, [input('1', 'Username', 'ravi01'), input('2', 'City', 'Pune')], navigationRoute);
    expect([...byRoute.inline]).toEqual(['ravi01']);
    const byButton = signupValues({ entryRoute: '/', testData: [] }, [input('1', 'Work email', 'a@b.co', { elementType: 'email' }), click('Click on "Create account" button')], navigationRoute);
    expect([...byButton.inline]).toEqual(['a@b.co']);
  });

  it('leaves a login alone: the account must already exist', () => {
    const login = signupValues({ entryRoute: '/login', testData: [] }, [input('1', 'Email', 'a@b.co', { elementType: 'email' }), click('Click on "Sign in" button')], navigationRoute);
    expect(login.inline.size).toBe(0);
  });

  it('makes a TEST_DATA email unique at its definition, so every step uses the same value', () => {
    const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/register', startedAt: RECORDED, testData: [{ name: 'email', envName: 'TEST_EMAIL', kind: 'email', secret: false, fieldLabel: 'Email', defaultValue: 'ravi@example.com' }] };
    const out = buildPlaywrightSpec(session, [input('1', 'Email', 'TEST_DATA.email', { dataRef: 'email', elementType: 'email' }), { ...input('2', 'Username', 'ravi01'), step: 2 }], [
      { id: 'cp', sessionId: 's', kind: 'text_equals', selector: '#hello', expectedValue: 'Welcome ravi01', actualValue: '', status: 'pass', createdAt: 5 } as any,
    ]);
    expect(out).toContain('email: process.env.TEST_EMAIL ?? unique("ravi@example.com"),');
    expect(out).toContain('.fill(unique("ravi01"));');
    expect(out).toContain('toHaveText(`Welcome ${unique("ravi01")}`)');
    expect(out.indexOf('const unique =')).toBeLessThan(out.indexOf('const TEST_DATA'));
  });
});

describe('values the app generated', () => {
  const step = (id: string, over: any): any => ({ id, kind: 'click', label: 'Click', selector: '#x', timestamp: 1, step: 1, ...over });
  const typed = (id: string, field: string, value: string): any => step(id, { kind: 'input', label: `Enter "${value}" in "${field}" field`, inputValue: value });

  it('reads an order number from the message the earlier step showed', () => {
    const steps = [step('a', { outcome: { appeared: [{ role: 'alert', text: 'Order #48213 confirmed' }], disappeared: [] } }), typed('b', 'Order ID', '48213')];
    const found = findCaptures(steps).get('a');
    expect(found).toEqual([{ name: 'orderId', value: '48213', pattern: 'Order\\s+#\\s*(\\d+)', from: 'page' }]);
    expect(new RegExp(found![0]!.pattern).exec('Thanks! Order  #99001 confirmed')?.[1]).toBe('99001');
  });

  it('reads an id from the address the step went to', () => {
    const steps = [step('a', { outcome: { urlChangedTo: '/tickets/TK-7781/edit', appeared: [], disappeared: [] } }), typed('b', 'Ticket', 'TK-7781')];
    const [c] = findCaptures(steps).get('a')!;
    expect(c).toMatchObject({ from: 'url', value: 'TK-7781' });
    expect(new RegExp(c!.pattern).exec('http://x.test/tickets/TK-9000/edit')?.[1]).toBe('TK-9000');
  });

  it('ignores values the user typed first, words without digits and dates', () => {
    const shown = { outcome: { appeared: [{ role: 'alert', text: 'Saved PROMO2024 for 2026-12-11 Pune' }], disappeared: [] } };
    expect(findCaptures([typed('t', 'Code', 'PROMO2024'), step('a', shown), typed('b', 'Code', 'PROMO2024')]).size).toBe(0);
    expect(findCaptures([step('a', shown), typed('b', 'City', 'Pune')]).size).toBe(0);
    expect(findCaptures([step('a', shown), typed('b', 'Date', '2026-12-11')]).size).toBe(0);
  });

  it('fills from the captured value and checks text with it', () => {
    const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
    const out = buildPlaywrightSpec(session, [
      step('a', { step: 1, outcome: { appeared: [{ role: 'alert', text: 'Order #48213 confirmed' }], disappeared: [] } }),
      { ...typed('b', 'Order ID', '48213'), step: 2 },
    ], []);
    expect(out).toContain('const captured: Record<string, string> = {};');
    expect(out).toContain("captured.orderId = (await page.locator('body').innerText()).match(/Order\\s+#\\s*(\\d+)/)![1]!;");
    expect(out).toContain('.fill(captured.orderId);');
  });
});
