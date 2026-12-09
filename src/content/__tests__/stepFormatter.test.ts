import { describe, expect, it } from 'vitest';
import {
  shortcutFor,
  applyFrameContext,
  classifyElement,
  formatClickStep,
  formatHoverStep,
  formatInputStep,
  formatSelectStep,
} from '../stepFormatter';
import { formatNavigationRoute } from '../../shared/sanitize';
import { buildPlaywrightSpec, buildTestStepsMarkdown } from '../../services/exportService';
import type { ActionItem, RecordingSession } from '../../types/session';

describe('stepFormatter element rules and test-step exports', () => {
  it('classifies searchbox, autocomplete suggestion, button, link, checkbox, and hover menu', () => {
    document.body.innerHTML = `
      <form role="search">
        <input id="twotabsearchtextbox" type="text" placeholder="Search Amazon.in" />
      </form>
      <div role="listbox">
        <div role="option" class="s-suggestion">qubo <b>q500</b></div>
      </div>
      <a id="nav-link-accountList" href="/gp/css/homepage.html" data-nav-role="signin">Account &amp; Lists</a>
      <a id="orders-link" href="/gp/css/order-history">Your Orders</a>
      <button type="button" id="sign-in">Sign in</button>
      <label><input type="checkbox" id="remember" /> Remember me</label>
      <label for="sort">Sort by</label>
      <select id="sort"><option>Featured</option><option selected>Price: Low to High</option></select>
    `;

    const searchInput = document.getElementById('twotabsearchtextbox')!;
    const suggestion = document.querySelector('[role="option"]')!;
    const accountMenu = document.getElementById('nav-link-accountList')!;
    const ordersLink = document.getElementById('orders-link')!;
    const signInBtn = document.getElementById('sign-in')!;
    const rememberBox = document.getElementById('remember') as HTMLInputElement;
    const sortSelect = document.getElementById('sort') as HTMLSelectElement;

    document.body.insertAdjacentHTML(
      'beforeend',
      `<span class="a-button"><span class="a-button-inner"><input type="submit" value="Add to Cart" /><span class="a-button-text">Add to Cart</span></span></span>`
    );
    const amazonBtn = document.querySelector('.a-button')!;
    expect(classifyElement(amazonBtn)).toBe('button');
    expect(formatClickStep(amazonBtn)).toEqual({
      elementType: 'button',
      label: 'Click on "Add to Cart" button',
      result: 'Clicked button "Add to Cart"',
    });

    expect(classifyElement(searchInput)).toBe('searchbox');
    expect(classifyElement(suggestion)).toBe('suggestion');
    expect(classifyElement(accountMenu)).toBe('menu');
    expect(classifyElement(ordersLink)).toBe('link');
    expect(classifyElement(signInBtn)).toBe('button');
    expect(classifyElement(rememberBox)).toBe('checkbox');
    expect(classifyElement(sortSelect)).toBe('dropdown');

    expect(formatInputStep(searchInput, 'qubo q500', false, 'PARAM_1')).toEqual({
      elementType: 'search box',
      label: 'Enter "qubo q500" in "Search Amazon.in" search box',
      result: 'Entered "qubo q500"',
      inputValue: 'qubo q500',
    });

    expect(formatClickStep(suggestion)).toEqual({
      elementType: 'suggestion',
      label: 'Select "qubo q500" from search suggestions',
      result: 'Suggestion "qubo q500" selected',
    });

    expect(formatHoverStep(accountMenu)).toEqual({
      elementType: 'menu',
      label: 'Hover on "Account & Lists" menu',
      result: 'Hovered menu "Account & Lists"',
    });

    expect(formatClickStep(ordersLink)).toEqual({
      elementType: 'link',
      label: 'Click on "Your Orders" link',
      result: 'Clicked link "Your Orders"',
    });

    expect(formatClickStep(signInBtn)).toEqual({
      elementType: 'button',
      label: 'Click on "Sign in" button',
      result: 'Clicked button "Sign in"',
    });

    expect(formatClickStep(rememberBox, true)).toEqual({
      elementType: 'checkbox',
      label: 'Check "Remember me" checkbox',
      result: 'Checked',
    });

    expect(formatSelectStep(sortSelect, 'Price: Low to High')).toEqual({
      elementType: 'dropdown',
      label: 'Select "Price: Low to High" in "Sort by" dropdown',
      result: 'Selected "Price: Low to High"',
      inputValue: 'Price: Low to High',
    });
  });

  it('preserves safe query params while redacting sensitive query params in navigation routes', () => {
    expect(formatNavigationRoute('https://www.amazon.in/s?k=qubo+q500#top')).toBe(
      '/s?k=qubo+q500'
    );
    expect(
      formatNavigationRoute('https://app.example.com/auth?token=secret123&page=2')
    ).toBe('/auth?token=REDACTED&page=2');
  });

  it('exports readable Markdown test steps and Playwright steps with hover and fill values', () => {
    const session: RecordingSession = {
      id: 'sess-12345678',
      targetId: 'staging',
      targetLabel: 'Staging',
      origin: 'www.amazon.in',
      entryRoute: '/',
      status: 'stopped',
      collector: 'Stopped',
      startedAt: 1_700_000_000_000,
      stoppedAt: 1_700_000_010_000,
      segments: [{ id: 'seg-1', startedAt: 1_700_000_000_000, endedAt: 1_700_000_010_000 }],
      gaps: [],
    };
    const actions: ActionItem[] = [
      {
        id: 'a1',
        sessionId: session.id,
        step: 1,
        kind: 'input',
        elementType: 'search box',
        label: 'Enter "qubo q500" in "Search Amazon.in" search box',
        pageName: 'Home page',
        timestamp: 1_700_000_001_000,
        selector: '#twotabsearchtextbox',
        inputValue: 'qubo q500',
        durationMs: 40,
        result: 'Entered "qubo q500"',
      },
      {
        id: 'a2',
        sessionId: session.id,
        step: 2,
        kind: 'hover',
        elementType: 'menu',
        label: 'Hover on "Account & Lists" menu',
        pageName: 'Search results',
        timestamp: 1_700_000_003_000,
        selector: '#nav-link-accountList',
        durationMs: 0,
        result: 'Hovered menu "Account & Lists"',
      },
    ];

    const md = buildTestStepsMarkdown(session, actions, []);
    expect(md).toContain('| Step | Page | Test Step | Element Type | Selector | Expected Result |');
    expect(md).toContain('| 1 | Home page | Enter "qubo q500" in "Search Amazon.in" search box | search box |');
    expect(md).toContain('| 2 | Search results | Hover on "Account & Lists" menu | menu |');

    const pw = buildPlaywrightSpec(session, actions, []);
    expect(pw).toContain('await page.locator("#twotabsearchtextbox").fill("qubo q500");');
    expect(pw).toContain('await page.locator("#nav-link-accountList").hover();');

    const rolePw = buildPlaywrightSpec(
      session,
      [
        {
          id: 'a3',
          sessionId: session.id,
          step: 3,
          kind: 'click',
          elementType: 'button',
          label: 'Click on "Add to Cart" button',
          timestamp: 1_700_000_004_000,
          selector: 'role=button[name="Add to Cart"]',
          durationMs: 0,
          result: 'Clicked button "Add to Cart"',
        },
      ],
      []
    );
    expect(rolePw).toContain(
      'await page.getByRole("button", { name: "Add to Cart", exact: true }).click();'
    );

    const iframeStep = applyFrameContext(
      {
        elementType: 'button',
        label: 'Click on "Pay Now" button',
        result: 'Clicked button "Pay Now"',
      },
      'Payment'
    );
    expect(iframeStep.label).toBe('Click on "Pay Now" button (in iframe: Payment)');

    const iframeActions: ActionItem[] = [
      {
        id: 'a4',
        sessionId: session.id,
        step: 1,
        kind: 'click',
        elementType: 'button',
        label: iframeStep.label,
        pageName: 'Checkout page',
        frameLabel: 'Payment',
        frameSelector: 'iframe#payment-frame',
        timestamp: 1_700_000_005_000,
        selector: 'role=button[name="Pay Now"]',
        durationMs: 0,
        result: 'Clicked button "Pay Now"',
      },
    ];
    const iframePw = buildPlaywrightSpec(session, iframeActions, []);
    expect(iframePw).toContain(
      'await page.frameLocator("iframe#payment-frame").getByRole("button", { name: "Pay Now", exact: true }).click();'
    );
    const iframeMd = buildTestStepsMarkdown(session, iframeActions, []);
    expect(iframeMd).toContain('(in iframe: Payment)');
    expect(iframeMd).toContain('`iframe#payment-frame >> role=button[name="Pay Now"]`');
  });
});

describe('shortcutFor', () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...mods });
  const field = () => document.createElement('input');
  const plain = () => document.createElement('div');

  it('records Enter and Escape anywhere, arrows only inside selection widgets', () => {
    expect(shortcutFor(key('Enter'), field())).toBe('Enter');
    expect(shortcutFor(key('ArrowDown'), plain())).toBeNull();
    const combo = document.createElement('input');
    combo.setAttribute('role', 'combobox');
    expect(shortcutFor(key('ArrowDown'), combo)).toBe('ArrowDown');
    expect(shortcutFor(key('a'), field())).toBeNull();
  });

  it('records app shortcuts as ControlOrMeta so a Mac recording replays elsewhere', () => {
    expect(shortcutFor(key('k', { metaKey: true }), plain())).toBe('ControlOrMeta+K');
    expect(shortcutFor(key('s', { ctrlKey: true, shiftKey: true }), plain())).toBe('ControlOrMeta+Shift+S');
    expect(shortcutFor(key('n', { altKey: true }), plain())).toBe('Alt+N');
  });

  it('skips text editing shortcuts in fields, key repeats and modifier keys alone', () => {
    expect(shortcutFor(key('v', { metaKey: true }), field())).toBeNull();
    expect(shortcutFor(key('a', { ctrlKey: true }), field())).toBeNull();
    expect(shortcutFor(key('v', { metaKey: true }), plain())).toBe('ControlOrMeta+V');
    expect(shortcutFor(key('Enter', { repeat: true }), field())).toBeNull();
    expect(shortcutFor(key('Control', { ctrlKey: true }), plain())).toBeNull();
  });
});
