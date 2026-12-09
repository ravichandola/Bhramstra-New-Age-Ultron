import { beforeEach, describe, expect, it, vi } from 'vitest';
import { performAction } from '../page/act';
import { observePage } from '../page/observe';
import { classifyRisk, isInScope } from '../safety';
import type { AgentAction } from '../types';

const ORIGIN = 'http://localhost:3000';
const act = (partial: Partial<AgentAction> & Pick<AgentAction, 'type'>): AgentAction => ({
  thought: '',
  id: null,
  text: null,
  expected: null,
  severity: null,
  ...partial,
});
const observe = (secrets?: { username?: string; password?: string }) =>
  observePage(document, { checkLayout: false, secrets });
const idOf = (obs: ReturnType<typeof observe>, name: string) => {
  const found = obs.elements.find((e) => e.name === name);
  if (!found) throw new Error(`no element named ${name}`);
  return found.id;
};

beforeEach(() => {
  document.body.innerHTML = `
    <h1>Sign in</h1>
    <form id="f">
      <label for="u">Email</label><input id="u" type="email" required />
      <label>Password <input id="p" type="password" /></label>
      <select id="role" aria-label="Role"><option value="a">Admin</option><option value="v">Viewer</option></select>
      <button type="submit">Log in</button>
    </form>
    <button id="del">Delete account</button>
    <a href="/about">About</a>
    <a href="https://evil.example/x">Elsewhere</a>
    <div role="alert">Welcome back</div>
    <div hidden><button>Ghost</button></div>`;
});

describe('safety', () => {
  it('flags destructive, money, session and outbound actions', () => {
    expect(classifyRisk('Delete account')).toMatch(/deletes/);
    expect(classifyRisk('Place order')).toMatch(/money/);
    expect(classifyRisk('Sign out')).toMatch(/session/);
    expect(classifyRisk('Send message')).toMatch(/other people/);
  });

  it('leaves ordinary controls alone', () => {
    expect(classifyRisk('Log in')).toBeUndefined();
    expect(classifyRisk('Search')).toBeUndefined();
    expect(classifyRisk('')).toBeUndefined();
  });

  it('keeps navigation on the starting origin', () => {
    expect(isInScope('/a', ORIGIN, `${ORIGIN}/x`)).toBe(true);
    expect(isInScope('https://evil.example', ORIGIN)).toBe(false);
    expect(isInScope('javascript:alert(1)', ORIGIN)).toBe(false);
  });
});

describe('observePage', () => {
  it('lists visible controls with names, skips hidden ones, and surfaces alerts', () => {
    const obs = observe();
    const names = obs.elements.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['Email', 'Password', 'Role', 'Log in', 'Delete account', 'About']));
    expect(names).not.toContain('Ghost');
    expect(obs.messages).toEqual(['Welcome back']);
    expect(obs.headings).toEqual(['Sign in']);
    expect(obs.elements.map((e) => e.id)).toEqual(obs.elements.map((_, i) => i + 1));
  });

  it('marks required fields, dropdown options and risky buttons', () => {
    const obs = observe();
    expect(obs.elements.find((e) => e.name === 'Email')).toMatchObject({ required: true, type: 'email' });
    expect(obs.elements.find((e) => e.name === 'Role')?.options).toEqual(['Admin', 'Viewer']);
    expect(obs.elements.find((e) => e.name === 'Delete account')?.risky).toBeTruthy();
    expect(obs.elements.find((e) => e.name === 'Log in')?.risky).toBeUndefined();
  });

  it('never shows a password, and swaps credential values for placeholders', () => {
    (document.getElementById('p') as HTMLInputElement).value = 'hunter2';
    (document.getElementById('u') as HTMLInputElement).value = 'me@x.com';
    const obs = observe({ username: 'me@x.com', password: 'hunter2' });
    expect(JSON.stringify(obs)).not.toContain('hunter2');
    expect(obs.elements.find((e) => e.name === 'Password')?.value).toBe('••••');
    expect(obs.elements.find((e) => e.name === 'Email')?.value).toBe('{{username}}');
  });

  it('reports a native validation message once a field is invalid', () => {
    const email = document.getElementById('u') as HTMLInputElement;
    email.value = 'nope';
    expect(observe().elements.find((e) => e.name === 'Email')?.invalid).toBeTruthy();
  });

  it('caps the list and says so', () => {
    document.body.innerHTML = Array.from({ length: 10 }, (_, i) => `<button>B${i}</button>`).join('');
    const obs = observePage(document, { checkLayout: false, maxElements: 4 });
    expect(obs.elements).toHaveLength(4);
    expect(obs.truncated).toBe(true);
  });
});

describe('performAction', () => {
  const ctx = { scopeOrigin: ORIGIN };

  it('types with credential placeholders and fires input + change so frameworks notice', async () => {
    const obs = observe();
    const input = document.getElementById('u') as HTMLInputElement;
    const onInput = vi.fn();
    const onChange = vi.fn();
    input.addEventListener('input', onInput);
    input.addEventListener('change', onChange);
    const res = await performAction(
      document,
      act({ type: 'type', id: idOf(obs, 'Email'), text: '{{username}}' }),
      { ...ctx, secrets: { username: 'real@user.com' } }
    );
    expect(input.value).toBe('real@user.com');
    expect(onInput).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.message).toContain('{{username}}');
    expect(res.message).not.toContain('real@user.com');
  });

  it('never echoes a typed password back in the result message', async () => {
    const obs = observe();
    const res = await performAction(
      document,
      act({ type: 'type', id: idOf(obs, 'Password'), text: '{{password}}' }),
      { ...ctx, secrets: { password: 'hunter2' } }
    );
    expect((document.getElementById('p') as HTMLInputElement).value).toBe('hunter2');
    expect(res.message).not.toContain('hunter2');
  });

  it('clicks ordinary buttons and reports it', async () => {
    const obs = observe();
    const onClick = vi.fn((e: Event) => e.preventDefault());
    document.querySelector('button[type="submit"]')!.addEventListener('click', onClick);
    const res = await performAction(document, act({ type: 'click', id: idOf(obs, 'Log in') }), ctx);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ ok: true, status: 'done' });
  });

  it('refuses a risky click unless the tester approved that element', async () => {
    const obs = observe();
    const id = idOf(obs, 'Delete account');
    const onClick = vi.fn();
    document.getElementById('del')!.addEventListener('click', onClick);

    const blocked = await performAction(document, act({ type: 'click', id }), ctx);
    expect(blocked.status).toBe('blocked-risky');
    expect(onClick).not.toHaveBeenCalled();

    const allowed = await performAction(document, act({ type: 'click', id }), { ...ctx, approvedRiskyIds: new Set([id]) });
    expect(allowed.status).toBe('done');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not follow links off the site, but follows in-scope ones', async () => {
    const obs = observe();
    const external = await performAction(document, act({ type: 'click', id: idOf(obs, 'Elsewhere') }), ctx);
    expect(external.status).toBe('blocked-scope');
    document.querySelector('a[href="/about"]')!.addEventListener('click', (e) => e.preventDefault());
    const internal = await performAction(document, act({ type: 'click', id: idOf(obs, 'About') }), ctx);
    expect(internal.status).toBe('done');
  });

  it('selects an option by its label, and lists choices when it cannot find one', async () => {
    const obs = observe();
    const id = idOf(obs, 'Role');
    const ok = await performAction(document, act({ type: 'select', id, text: 'viewer' }), ctx);
    expect((document.getElementById('role') as HTMLSelectElement).value).toBe('v');
    expect(ok.ok).toBe(true);
    const miss = await performAction(document, act({ type: 'select', id, text: 'Root' }), ctx);
    expect(miss.ok).toBe(false);
    expect(miss.message).toContain('Admin');
  });

  it('refuses to navigate outside the scope', async () => {
    const res = await performAction(document, act({ type: 'navigate', text: 'https://evil.example/' }), ctx);
    expect(res.status).toBe('blocked-scope');
  });

  it('tells the model when an element is stale or missing instead of throwing', async () => {
    const obs = observe();
    const id = idOf(obs, 'Log in');
    document.querySelector('button[type="submit"]')!.remove();
    expect((await performAction(document, act({ type: 'click', id }), ctx)).status).toBe('not-found');
    expect((await performAction(document, act({ type: 'click' }), ctx)).ok).toBe(false);
  });

  it('presses Enter in a field and submits its form', async () => {
    const obs = observe();
    const form = document.getElementById('f') as HTMLFormElement;
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener('submit', onSubmit);
    (document.getElementById('u') as HTMLInputElement).value = 'a@b.co';
    await performAction(document, act({ type: 'press', id: idOf(obs, 'Email'), text: 'Enter' }), ctx);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('leaves loop-level actions to the loop', async () => {
    for (const type of ['wait', 'report_bug', 'done'] as const) {
      expect((await performAction(document, act({ type }), ctx)).status).toBe('noop');
    }
  });
});
