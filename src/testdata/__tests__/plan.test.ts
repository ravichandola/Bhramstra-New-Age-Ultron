import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec, buildSessionCsv, buildSessionJson, buildTestStepsMarkdown } from '../../services/exportService';
import { applyTestData, applyTestVariables, detectTestData, envNameFor } from '../plan';

const input = (id: string, field: string, value: string, over = {}): any => ({
  id, sessionId: 's', step: Number(id.slice(1)), kind: 'input', elementType: 'text box', timestamp: 0, selector: '#x', durationMs: 0,
  label: `Enter "${value}" in "${field}" text box`, result: `Entered "${value}"`, inputValue: value, ...over,
});
const CARD = '4111 1111 1111 1111';
const actions = [
  input('a1', 'Email address', 'ravi@example.com'),
  input('a2', 'Card number', CARD),
  input('a3', 'Search', 'red shoes'),
  input('a4', 'Email address', 'ravi@example.com'),
  input('a5', 'Email', 'other@example.com'),
];

describe('detectTestData', () => {
  const vars = detectTestData(actions);

  it('finds personal data and secrets, and leaves ordinary text', () => {
    expect(vars.map((v) => [v.name, v.kind, v.secret])).toEqual([
      ['emailAddress', 'email', false],
      ['cardNumber', 'card', true],
      ['email', 'email', false],
    ]);
  });

  it('reuses one variable for the same value, and never keeps a secret value', () => {
    expect(vars[0]?.actionIds).toEqual(['a1', 'a4']);
    expect(vars[0]?.defaultValue).toBe('ravi@example.com');
    expect(vars[1]?.defaultValue).toBe('');
    expect(vars[1]?.envName).toBe('TEST_CARD_NUMBER');
  });

  it('honours valid name overrides and ignores invalid or clashing ones', () => {
    const [first] = vars;
    const renamed = detectTestData(actions, { [first!.key]: 'loginEmail', [vars[2]!.key]: 'bad name!' });
    expect(renamed.map((v) => v.name)).toEqual(['loginEmail', 'cardNumber', 'email']);
    const clash = detectTestData(actions, { [first!.key]: 'email' });
    expect(new Set(clash.map((v) => v.name)).size).toBe(3);
  });

  it('builds env names', () => {
    expect(envNameFor('loginEmail')).toBe('TEST_LOGIN_EMAIL');
  });
});

describe('applyTestData and exports', () => {
  const vars = detectTestData(actions);
  const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
  const exportActions = applyTestData(actions, vars);
  const exportSession = applyTestVariables(session, vars);

  it('replaces values in labels, results and inputValue, and marks the variable', () => {
    expect(exportActions[1]).toMatchObject({
      label: 'Enter TEST_DATA.cardNumber in "Card number" text box',
      result: 'Entered TEST_DATA.cardNumber',
      inputValue: 'TEST_DATA.cardNumber',
      dataRef: 'cardNumber',
    });
    expect(exportActions[2]).toEqual(actions[2]); // ordinary text untouched
  });

  it('never writes a secret to any export format', () => {
    const everything = [
      buildPlaywrightSpec(exportSession, exportActions, []),
      buildTestStepsMarkdown(exportSession, exportActions, []),
      buildSessionJson(exportSession, exportActions, []),
      buildSessionCsv(exportSession, exportActions, []),
    ].join('\n');
    expect(everything).not.toContain('4111');
    expect(everything).not.toContain('1111 1111');
  });

  it('emits TEST_DATA and fills from it in the Playwright spec', () => {
    const pw = buildPlaywrightSpec(exportSession, exportActions, []);
    expect(pw).toContain('const TEST_DATA = {');
    expect(pw).toContain('emailAddress: process.env.TEST_EMAIL_ADDRESS ?? "ravi@example.com",');
    expect(pw).toContain('get cardNumber() { return requiredData("TEST_CARD_NUMBER", "Card number"); },');
    expect(pw).toContain('.fill(TEST_DATA.cardNumber);');
    expect(pw).toContain('.fill("red shoes");');
    expect(pw).toContain('//   TEST_CARD_NUMBER: Card number (secret, not stored in this file)');
  });

  it('lists the variables in the Markdown and leaves exports unchanged without variables', () => {
    const md = buildTestStepsMarkdown(exportSession, exportActions, []);
    expect(md).toContain('## Test Data');
    expect(md).toContain('_secret: set the environment variable_');
    expect(applyTestVariables(session, [])).toBe(session);
    expect(buildPlaywrightSpec(session, actions, [])).not.toContain('TEST_DATA');
  });
});
