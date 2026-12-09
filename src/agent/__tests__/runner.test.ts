import { describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../../ai/types';
import { AgentLlmError } from '../llm/errors';
import { formatElement, stepPrompt, systemPrompt } from '../playbook';
import { type ApprovalDecision, type PageBridge, type RunDeps, runAgent, type RunResult } from '../runner';
import { createTabBridge } from '../tabBridge';
import { validateAction } from '../validateAction';
import type { ActionResult, AgentAction, ObservedElement, PageObservation } from '../types';

const ORIGIN = 'http://app.test';
const SECRETS = { username: 'real@user.com', password: 'hunter2' };

const A = (partial: Partial<AgentAction> & Pick<AgentAction, 'type'>): AgentAction => ({
  thought: 'because',
  id: null,
  text: null,
  expected: null,
  severity: null,
  ...partial,
});
const el = (id: number, name: string, extra: Partial<ObservedElement> = {}): ObservedElement => ({
  id,
  tag: 'button',
  role: 'button',
  name,
  ...extra,
});
const obs = (url: string, elements: ObservedElement[], extra: Partial<PageObservation> = {}): PageObservation => ({
  url,
  title: 'T',
  elements,
  headings: [],
  messages: [],
  textExcerpt: '',
  content: [],
  truncated: false,
  ...extra,
});
const ok = (message = 'ok'): ActionResult => ({ ok: true, status: 'done', message });

/** Model that plays back a script, one answer per call. */
function scripted(answers: Array<AgentAction | unknown | Error>) {
  const prompts: string[] = [];
  const provider: AiProvider = {
    availability: async () => 'available',
    prepare: async () => {},
    generateJson: vi.fn(async ({ prompt }) => {
      prompts.push(prompt);
      const next = answers.shift();
      if (next === undefined) return A({ type: 'done', text: 'script ended' });
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  return { provider, prompts };
}

function fakePage(initial: PageObservation, handle?: (a: AgentAction, approved: number[]) => ActionResult | void) {
  const state = { current: initial, acts: [] as AgentAction[] };
  const page: PageBridge = {
    observe: vi.fn(async () => state.current),
    act: vi.fn(async (action, opts) => {
      state.acts.push(action);
      return handle?.(action, opts.approvedRiskyIds) ?? ok(`did ${action.type}`);
    }),
  };
  return { page, state };
}

const run = (deps: Partial<RunDeps> & Pick<RunDeps, 'provider' | 'page'>, config: Partial<Parameters<typeof runAgent>[1]> = {}): Promise<RunResult> =>
  runAgent(
    { askApproval: async () => 'skip', sleep: async () => {}, ...deps },
    { level: 'experienced', scopeOrigin: ORIGIN, ...config }
  );

describe('validateAction', () => {
  it('accepts a complete action and repairs a stringly id', () => {
    expect(validateAction({ thought: 't', type: 'CLICK', id: '4', text: null })).toMatchObject({ type: 'click', id: 4 });
  });

  it('rejects unknown types, missing ids and missing text with a message the model can use', () => {
    expect(() => validateAction({ type: 'hack' })).toThrow(/must be one of/);
    expect(() => validateAction({ type: 'click', id: null })).toThrow(/needs an element/);
    expect(() => validateAction({ type: 'press', id: null, text: '' })).toThrow(/needs "text"/);
    expect(() => validateAction('click')).toThrow();
  });

  it('defaults a bug to medium severity and allows typing an empty string', () => {
    expect(validateAction({ type: 'report_bug', text: 'x', id: null }).severity).toBe('medium');
    expect(validateAction({ type: 'type', id: 2, text: '' }).text).toBe('');
  });
});

describe('playbook', () => {
  it('gives the experienced tester the fuller playbook', () => {
    expect(systemPrompt('experienced').length).toBeGreaterThan(systemPrompt('junior').length * 1.5);
    expect(systemPrompt('experienced')).toMatch(/boundary values/);
    expect(systemPrompt('junior')).toMatch(/page by page/i);
  });

  it('formats controls compactly with the facts a tester needs', () => {
    const line = formatElement(el(3, 'Email', { role: 'textbox', type: 'email', required: true, invalid: 'Enter an email' }));
    expect(line).toBe('[3] textbox "Email" type=email required INVALID: "Enter an email"');
    expect(formatElement(el(5, 'Delete', { risky: 'deletes data', disabled: true }))).toContain('RISKY (deletes data)');
  });

  it('tells the model credentials exist without containing them', () => {
    const prompt = stepPrompt({ secrets: SECRETS, observation: obs(`${ORIGIN}/`, []), recent: [], bugTitles: [], skipped: [], stepsLeft: 5 });
    expect(prompt).toContain('{{username}} and {{password}}');
    expect(prompt).not.toContain('hunter2');
    expect(prompt).not.toContain('real@user.com');
  });
});

describe('runAgent', () => {
  it('runs steps until the model says done, logging each', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Email', { role: 'textbox' }), el(2, 'Log in')]));
    const { provider } = scripted([
      A({ type: 'type', id: 1, text: '{{username}}' }),
      A({ type: 'click', id: 2 }),
      A({ type: 'done', text: 'Login works.' }),
    ]);
    const events: string[] = [];
    const result = await run({ provider, page, onEvent: (e) => events.push(e.type) }, { secrets: SECRETS });
    expect(result.status).toBe('completed');
    expect(result.summary).toBe('Login works.');
    expect(result.steps.map((s) => s.label)).toEqual(['type [1] "Email" "{{username}}"', 'click [2] "Log in"', 'done "Login works."']);
    expect(events).toContain('finished');
    expect(page.act).toHaveBeenCalledTimes(2);
  });

  it('never puts a credential in anything sent to the model or logged', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Password', { role: 'textbox' })]));
    const { provider, prompts } = scripted([A({ type: 'type', id: 1, text: '{{password}}' })]);
    const result = await run({ provider, page }, { secrets: SECRETS });
    expect(JSON.stringify(prompts)).not.toContain('hunter2');
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect((page.act as ReturnType<typeof vi.fn>).mock.calls[0]?.[1].secrets).toEqual(SECRETS);
  });

  it('records a bug once, with evidence, and ignores a duplicate', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Save')], { messages: ['undefined'] }));
    const bug = A({ type: 'report_bug', text: 'Error message shows "undefined"', expected: 'A clear message', severity: 'high' });
    const { provider } = scripted([bug, { ...bug, text: 'error message shows "UNDEFINED"' }, A({ type: 'done', text: 'ok' })]);
    const result = await run({ provider, page });
    expect(result.bugs).toHaveLength(1);
    expect(result.bugs[0]).toMatchObject({ severity: 'high', expected: 'A clear message', evidence: expect.arrayContaining(['undefined']) });
  });

  it('asks before a risky click and uses it only when allowed', async () => {
    const handle = (_a: AgentAction, approved: number[]): ActionResult =>
      approved.includes(1) ? ok('Clicked') : { ok: false, status: 'blocked-risky', message: 'blocked' };
    const risky = obs(`${ORIGIN}/`, [el(1, 'Delete account', { risky: 'deletes data' })]);

    const allow = fakePage(risky, handle);
    const ask = vi.fn(async (): Promise<ApprovalDecision> => 'allow');
    const allowed = await run({ provider: scripted([A({ type: 'click', id: 1 })]).provider, page: allow.page, askApproval: ask });
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ name: 'Delete account', reason: 'deletes data' }), undefined);
    expect(allowed.steps[0]?.result.message).toContain('Tester approved');
    expect(allowed.skipped).toEqual([]);

    const deny = fakePage(risky, handle);
    const denied = await run({ provider: scripted([A({ type: 'click', id: 1 })]).provider, page: deny.page, askApproval: async () => 'skip' });
    expect(denied.skipped).toEqual(['Delete account']);
    expect(denied.steps[0]?.result.ok).toBe(false);
    expect(deny.state.acts).toHaveLength(1);
  });

  it('tells the model what the tester declined so it stops asking', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Delete account', { risky: 'x' })]), () => ({ ok: false, status: 'blocked-risky', message: 'b' }));
    const { provider, prompts } = scripted([A({ type: 'click', id: 1 }), A({ type: 'done', text: 'x' })]);
    await run({ provider, page });
    expect(prompts[1] ?? '').toContain('THE USER SAID NO TO: "Delete account"');
  });

  it('retries an unusable answer, then recovers', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Go')]));
    const { provider, prompts } = scripted([{ type: 'click', id: null }, A({ type: 'click', id: 1 }), A({ type: 'done', text: 'ok' })]);
    const result = await run({ provider, page });
    expect(result.status).toBe('completed');
    expect(prompts[1] ?? '').toContain('needs an element "id"');
  });

  it('gives up with a clear error when the model keeps returning junk', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Go')]));
    const junk = Array.from({ length: 12 }, () => ({ type: 'nope' }));
    const result = await run({ provider: scripted(junk).provider, page });
    expect(result.status).toBe('error');
    expect(result.summary).toMatch(/unusable answers/);
  });

  it('stops with the vendor message on an auth error', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, []));
    const { provider } = scripted([new AgentLlmError('auth', 'Claude rejected this API key')]);
    const result = await run({ provider, page });
    expect(result).toMatchObject({ status: 'error', summary: 'Claude rejected this API key' });
  });

  it('retries once after a rate limit, then continues', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, []));
    const calls = [new AgentLlmError('rate-limit', 'slow down'), A({ type: 'done', text: 'fine' })];
    const provider: AiProvider = {
      availability: async () => 'available',
      prepare: async () => {},
      generateJson: vi.fn(async () => {
        const next = calls.shift()!;
        if (next instanceof Error) throw next;
        return next;
      }),
    };
    const result = await run({ provider, page });
    expect(result.status).toBe('completed');
    expect(provider.generateJson).toHaveBeenCalledTimes(2);
  });

  it('nudges, then stops, a model that repeats itself', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Go')]));
    const same = Array.from({ length: 8 }, () => A({ type: 'click', id: 1 }));
    const { provider, prompts } = scripted(same);
    const result = await run({ provider, page });
    expect(result.status).toBe('stuck');
    expect(prompts.some((p) => p.includes('repeating the same step'))).toBe(true);
    expect(result.steps.length).toBe(4);
  });

  it('respects the step budget', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'A'), el(2, 'B')]));
    const alternating = Array.from({ length: 20 }, (_, i) => A({ type: 'click', id: (i % 2) + 1 }));
    const result = await run({ provider: scripted(alternating).provider, page }, { maxSteps: 3 });
    expect(result.status).toBe('budget');
    expect(result.steps).toHaveLength(3);
  });

  it('stops immediately when the tester aborts', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Go')]));
    const controller = new AbortController();
    const provider: AiProvider = {
      availability: async () => 'available',
      prepare: async () => {},
      generateJson: vi.fn(async () => {
        controller.abort();
        return A({ type: 'click', id: 1 });
      }),
    };
    const result = await run({ provider, page }, { signal: controller.signal });
    expect(result.status).toBe('stopped');
  });

  it('stops if the page leaves the site under test', async () => {
    const { page } = fakePage(obs('https://other.example/', [el(1, 'x')]));
    const result = await run({ provider: scripted([]).provider, page });
    expect(result.status).toBe('stopped');
    expect(result.summary).toMatch(/left the site/);
  });

  it('stays on the provider sign-in page when SSO is chosen, and still refuses other sites', async () => {
    const idp = 'https://login.microsoftonline.com/oauth2/authorize';
    const first = fakePage(obs(idp, [el(1, 'Next')]));
    const ok1 = await run({ provider: scripted([A({ type: 'done', text: 'ok' })]).provider, page: first.page }, { sso: 'microsoft' });
    expect(ok1.status).toBe('completed');

    const wrong = fakePage(obs('https://accounts.google.com/signin', [el(1, 'Next')]));
    const res = await run({ provider: scripted([]).provider, page: wrong.page }, { sso: 'microsoft' });
    expect(res.status).toBe('stopped');
  });

  it('sends the provider origins to the page with every action and sign-in guidance to the model', async () => {
    const { page } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Sign in with GitHub')]));
    const s = scripted([A({ type: 'click', id: 1 }), A({ type: 'done', text: 'ok' })]);
    await run({ provider: s.provider, page }, { sso: 'github', secrets: SECRETS });
    expect(page.act).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ extraOrigins: ['https://github.com'] }));
    expect(s.prompts[0]).toContain('GitHub single sign-on');
    expect(s.prompts.join('')).not.toContain('hunter2');
  });

  it('survives a page that is briefly unreadable while it loads', async () => {
    let calls = 0;
    const page: PageBridge = {
      observe: vi.fn(async () => {
        if (++calls < 3) throw new Error('Receiving end does not exist');
        return obs(`${ORIGIN}/`, [el(1, 'Go')]);
      }),
      act: vi.fn(async () => ok()),
    };
    const result = await run({ provider: scripted([A({ type: 'done', text: 'ok' })]).provider, page });
    expect(result.status).toBe('completed');
  });

  it('errors clearly when the page can never be read', async () => {
    const page: PageBridge = { observe: async () => { throw new Error('no tab'); }, act: async () => ok() };
    const result = await run({ provider: scripted([]).provider, page });
    expect(result).toMatchObject({ status: 'error' });
    expect(result.summary).toContain('no tab');
  });

  it('junior tester moves on to an unseen page after a page has had its share of steps', async () => {
    const links = [el(1, 'Pricing', { role: 'link', href: `${ORIGIN}/pricing` }), el(2, 'Poke')];
    const { page, state } = fakePage(obs(`${ORIGIN}/`, links));
    // Alternate two controls so the repeat guard stays quiet while the page-step budget runs out.
    const pokes = Array.from({ length: 30 }, (_, i) => A({ type: i % 2 ? 'wait' : 'click', id: i % 2 ? null : 2, text: String(i) }));
    const result = await run({ provider: scripted(pokes).provider, page }, { level: 'junior', maxSteps: 12 });
    expect(result.steps.some((s) => s.label.startsWith('move on:'))).toBe(true);
    expect(state.acts.some((a) => a.type === 'click' && a.id === 1)).toBe(true);
  });

  it('visits pages and reports them', async () => {
    const { page, state } = fakePage(obs(`${ORIGIN}/`, [el(1, 'Go')]), (a) => {
      if (a.type === 'click') state.current = obs(`${ORIGIN}/next`, [el(1, 'Back')]);
    });
    const { provider } = scripted([A({ type: 'click', id: 1 }), A({ type: 'done', text: 'ok' })]);
    const result = await run({ provider, page });
    expect(result.pagesVisited).toEqual([`${ORIGIN}/`, `${ORIGIN}/next`]);
  });

  it('keeps junior history short and experienced history long', async () => {
    const make = () => fakePage(obs(`${ORIGIN}/`, [el(1, 'A'), el(2, 'B')]));
    const script = () => [...Array.from({ length: 7 }, (_, i) => A({ type: 'click', id: (i % 2) + 1 })), A({ type: 'done', text: 'x' })];
    const j = scripted(script());
    await run({ provider: j.provider, page: make().page }, { level: 'junior' });
    const e = scripted(script());
    await run({ provider: e.provider, page: make().page }, { level: 'experienced' });
    const count = (p: string) => (p.match(/^ {2}\d+\. /gm) ?? []).length;
    expect(count(j.prompts[7] ?? '')).toBe(3);
    expect(count(e.prompts[7] ?? '')).toBe(7);
  });
});

describe('createTabBridge', () => {
  it('unwraps observations and results', async () => {
    const send = vi.fn(async (_id: number, m: { type: string }) =>
      m.type === 'AGENT_OBSERVE'
        ? { ok: true as const, observation: obs(`${ORIGIN}/`, []) }
        : { ok: true as const, result: ok('clicked') }
    );
    const bridge = createTabBridge(7, send as never);
    expect((await bridge.observe({ maxElements: 10 })).url).toBe(`${ORIGIN}/`);
    expect((await bridge.act(A({ type: 'click', id: 1 }), { scopeOrigin: ORIGIN, approvedRiskyIds: [] })).message).toBe('clicked');
    expect(send.mock.calls[0]?.[0]).toBe(7);
  });

  it('treats no reply to an action as a navigation, and surfaces page errors', async () => {
    const bridge = createTabBridge(1, (async () => undefined) as never);
    expect((await bridge.act(A({ type: 'click', id: 1 }), { scopeOrigin: ORIGIN, approvedRiskyIds: [] })).ok).toBe(true);
    await expect(bridge.observe({ maxElements: 5 })).rejects.toThrow(/did not answer/);
    const broken = createTabBridge(1, (async () => ({ ok: false, error: 'boom' })) as never);
    await expect(broken.observe({ maxElements: 5 })).rejects.toThrow('boom');
  });
});

describe('junior (on-device) tester', () => {
  const bigPage = () =>
    obs('http://app.test/', Array.from({ length: 40 }, (_, i) => el(i + 1, `Item ${i + 1}`)), {
      content: Array.from({ length: 30 }, (_, i) => `Title number ${i + 1}`),
      textExcerpt: 'long page text',
    });

  it('sends a short page description and the plain schema, and accepts 0 / empty as "unused"', async () => {
    const { provider, prompts } = scripted([{ thought: 't', type: 'click', id: 2, text: '', expected: '', severity: 'none' }]);
    const { page, state } = fakePage(bigPage());
    await run({ provider, page }, { level: 'junior', maxSteps: 1 });
    expect(prompts[0]).toContain('Item 20');
    expect(prompts[0]).not.toContain('Item 21');
    expect(prompts[0]).not.toContain('PAGE TEXT');
    const schema = (provider.generateJson as ReturnType<typeof vi.fn>).mock.calls[0]![0].schema;
    expect(JSON.stringify(schema)).not.toContain('"null"');
    expect(state.acts[0]).toMatchObject({ type: 'click', id: 2, text: null, severity: null });
  });

  it('retries with a tiny page when the model says the input is too large', async () => {
    const tooBig = Object.assign(new Error('too big'), { name: 'QuotaExceededError' });
    const { provider, prompts } = scripted([tooBig, A({ type: 'done', text: 'ok' })]);
    const { page } = fakePage(bigPage());
    const result = await run({ provider, page }, { level: 'junior' });
    expect(result.status).toBe('completed');
    expect(prompts).toHaveLength(2); // the compact prompt that was too big, then the tiny one
    expect(prompts[1]).toContain('Item 10');
    expect(prompts[1]).not.toContain('Item 11');
  });

  it('says why it gave up when every answer is unusable', async () => {
    const junk = { type: 'dance' };
    const { provider } = scripted(Array.from({ length: 12 }, () => junk));
    const { page } = fakePage(bigPage());
    const result = await run({ provider, page }, { level: 'junior' });
    expect(result.status).toBe('error');
    expect(result.summary).toMatch(/last problem: "type" must be one of/);
    expect(result.approxTokens).toBeGreaterThan(0);
  });
});
