import { beforeEach, describe, expect, it } from 'vitest';
import { enrichTestCase } from '../../testcase/agentEnrich';
import type { TestCase } from '../../testcase/types';
import { humanStep, whatChanged } from '../humanize';
import { observePage } from '../page/observe';
import { formatElement } from '../playbook';
import type { AgentAction, PageObservation } from '../types';

const act = (p: Partial<AgentAction> & Pick<AgentAction, 'type'>): AgentAction => ({ thought: '', id: null, text: null, expected: null, severity: null, ...p });
const look = () => observePage(document, { checkLayout: false });

beforeEach(() => {
  document.body.innerHTML = `
    <h1>Trending</h1>
    <article><h3>Intro to Rust in 10 minutes</h3><p>Ferris Academy · 1.2M views</p><button aria-label="Play">▶</button></article>
    <article><h3>Learn Go fast</h3><button aria-label="Play">▶</button></article>
    <input aria-label="Password" type="password" />`;
});

describe('reading the page like a person', () => {
  it('tells apart identical buttons by the card they sit in', () => {
    const plays = look().elements.filter((e) => e.name === 'Play');
    expect(plays.map((e) => e.context)).toEqual(['Intro to Rust in 10 minutes', 'Learn Go fast']);
    expect(formatElement(plays[0]!)).toContain('in "Intro to Rust in 10 minutes"');
  });

  it('lists readable text that is not clickable', () => {
    const { content } = look();
    expect(content).toContain('Intro to Rust in 10 minutes');
    expect(content).toContain('Ferris Academy · 1.2M views');
  });
});

describe('writing steps', () => {
  it('names the control, its kind and its card', () => {
    const el = look().elements.find((e) => e.context === 'Learn Go fast')!;
    expect(humanStep(act({ type: 'click', id: el.id }), el)).toBe('Click the "Play" button in "Learn Go fast"');
  });

  it('never writes a credential', () => {
    const el = look().elements.find((e) => e.type === 'password')!;
    const step = humanStep(act({ type: 'type', id: el.id, text: 'hunter2' }), el, { password: 'hunter2' });
    expect(step).toBe('Enter the password in the "Password" field');
  });

  it('reports what a person would see change', () => {
    const before = { url: 'https://x.test/', title: 'Home', headings: [], messages: [], content: [] } as unknown as PageObservation;
    const after = { url: 'https://x.test/watch?v=1', title: 'Intro to Rust', headings: ['Intro to Rust'], messages: [], content: [] } as unknown as PageObservation;
    expect(whatChanged(before, after)).toEqual(['Page title becomes "Intro to Rust"', 'Heading "Intro to Rust" is shown']);
  });
});

describe('enriching a recorded test case', () => {
  const step = (n: number, action: string, extra: object = {}) => ({
    id: `s${n}`, actionId: `a${n}`, step: n, action, expected: 'Page responds', assertion: null, assertValue: '', target: '', observed: '', validation: 'observed', included: true, edited: false, ...extra,
  });
  const tc = { id: 't', sessionId: 't', title: 'Staging: / journey', objective: 'x', preconditions: '', status: 'draft', generatedAt: 0, steps: [
    step(1, 'Click on "Play" button'),
    step(2, 'Click on "Play" button', { assertion: 'visible', expected: 'Player is visible' }),
  ] } as unknown as TestCase;

  it('pairs steps in order, keeps verified assertions, and does not mark them edited', () => {
    const out = enrichTestCase(
      tc,
      [
        { describe: 'Click the "Play" button in "Intro to Rust"', seen: ['Page title becomes "Intro to Rust"'], targetName: 'Play' },
        { describe: 'Click the "Play" button in "Learn Go"', seen: ['Something else'], targetName: 'Play' },
      ],
      { goal: 'Open a video' }
    );
    expect(out.steps[0]).toMatchObject({ action: 'Click the "Play" button in "Intro to Rust"', expected: 'Page title becomes "Intro to Rust"', edited: false });
    expect(out.steps[1]).toMatchObject({ action: 'Click the "Play" button in "Learn Go"', expected: 'Player is visible' });
    expect(out.title).toBe('AI test: Open a video');
  });
});
