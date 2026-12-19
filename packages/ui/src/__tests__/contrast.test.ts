// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Text colours must stay readable (4.5:1) on the surfaces the panel puts them on, in each of the four panel themes (the Admin Console's own bg and muted overrides are not covered). axe found the light
 * theme's accent text at 3.9 to 4.4:1 on its own tinted backgrounds; this keeps a token edit from bringing that back.
 */
const css = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');

function theme(name: string): Record<string, string> {
  const block = new RegExp(`(?::root,\\s*)?\\[data-theme='${name}'\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (!block) throw new Error(`no ${name} theme`);
  const tokens = Object.fromEntries([...block[1]!.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1]!, m[2]!]));
  for (const needed of ['bg', 'card', 'muted', 'accent', 'accent-text', 'success', 'warning', 'danger']) {
    if (!tokens[needed]) throw new Error(`${name} theme: --${needed} is missing or is not a 6-digit hex colour, which this test reads`);
  }
  return tokens;
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (top: string, bottom: string, alpha: number): string =>
  '#' + rgb(top).map((c, i) => Math.round(c * alpha + rgb(bottom)[i]! * (1 - alpha)).toString(16).padStart(2, '0')).join('');
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(['dark', 'light', 'reading', 'matrix'])('%s theme text contrast', (name) => {
  const t = theme(name);
  // Plain surfaces, and the tints the panel lays over them (selected tabs, chips, banners).
  const surfaces = (colour: string) => [t.bg!, t.card!, ...[0.1, 0.15].flatMap((a) => [mix(t[colour]!, t.bg!, a), mix(t[colour]!, t.card!, a)])];

  it('accent text is readable on the page, cards and accent tints', () => {
    for (const surface of surfaces('accent')) expect(ratio(t['accent-text']!, surface), `${t['accent-text']} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  });

  it('muted text is readable on the page and cards', () => {
    for (const surface of [t.bg!, t.card!]) expect(ratio(t.muted!, surface), `${t.muted} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  });

  it('success text is readable on the page, cards and success tints', () => {
    for (const surface of surfaces('success')) expect(ratio(t.success!, surface), `${t.success} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  });

  it('warning text is readable on the page, cards and warning tints', () => {
    for (const surface of surfaces('warning')) expect(ratio(t.warning!, surface), `${t.warning} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  });

  it('danger text is readable on the page, cards and danger tints', () => {
    for (const surface of surfaces('danger')) expect(ratio(t.danger!, surface), `${t.danger} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  });
});
