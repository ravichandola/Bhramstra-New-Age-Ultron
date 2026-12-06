import { beforeEach, describe, expect, it } from 'vitest';
import {
  evaluateControlSafety,
  evaluateDomSnapshotChecks,
  isValidPriceToken,
} from '../checks/evaluators';
import { collectDomSnapshotInPage } from '../domSnapshotCollector';
import {
  getDomainProfile,
  getTargetProfile,
} from '../profiles';
import { finalizeDomSnapshot } from '../snapshot';

describe('DOM snapshot collector and domain check evaluators', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('distinguishes loaded, broken, pending lazy, and placeholder images', () => {
    document.body.innerHTML = `
      <main>
        <img id="img-ok" src="http://127.0.0.1:4174/assets/ok.svg" alt="OK">
        <img id="img-broken" src="http://127.0.0.1:4174/assets/missing.png" alt="Broken">
        <img id="img-lazy" src="http://127.0.0.1:4174/assets/lazy.svg" loading="lazy" alt="Lazy">
        <img id="img-placeholder" alt="Placeholder">
      </main>
    `;

    const okImg = document.getElementById('img-ok') as HTMLImageElement;
    Object.defineProperty(okImg, 'complete', { value: true });
    Object.defineProperty(okImg, 'naturalWidth', { value: 80 });

    const brokenImg = document.getElementById('img-broken') as HTMLImageElement;
    Object.defineProperty(brokenImg, 'complete', { value: true });
    Object.defineProperty(brokenImg, 'naturalWidth', { value: 0 });

    const lazyImg = document.getElementById('img-lazy') as HTMLImageElement;
    Object.defineProperty(lazyImg, 'complete', { value: false });
    Object.defineProperty(lazyImg, 'naturalWidth', { value: 0 });

    const raw = collectDomSnapshotInPage({ budgetMs: 2000 });
    const snapshot = finalizeDomSnapshot(raw);

    const res = evaluateDomSnapshotChecks({
      pageId: 'page-1',
      snapshot,
      domainProfile: getDomainProfile('generic'),
      targetProfile: null,
      responseStatus: 200,
    });

    const statuses = new Map(res.outcomes.map((o) => [o.target, o.status]));
    expect(statuses.get('#img-ok')).toBe('PASS');
    expect(statuses.get('#img-broken')).toBe('FAIL');
    expect(statuses.get('#img-lazy')).toBe('SKIPPED');
    expect(statuses.get('#img-placeholder')).toBe('SKIPPED');

    const brokenOutcome = res.outcomes.find((o) => o.target === '#img-broken');
    expect(brokenOutcome?.category).toBe('BROKEN_IMAGE');
    expect(res.coverageEvents.some((e) => e.code === 'lazy_image_pending')).toBe(true);
    expect(res.coverageEvents.some((e) => e.code === 'placeholder_image')).toBe(true);
  });

  it('detects form labels via for/id, wrapping label, aria-label, and resolved aria-labelledby, and flags placeholder-only inputs', () => {
    document.body.innerHTML = `
      <form id="bank-form">
        <label for="f-for">Account Name</label>
        <input id="f-for" type="text">

        <label>Routing <input id="f-wrap" type="text"></label>

        <input id="f-aria" type="text" aria-label="Branch Code">

        <span id="ext-lbl">Swift Code</span>
        <input id="f-labelledby" type="text" aria-labelledby="ext-lbl">

        <input id="f-broken-ref" type="text" aria-labelledby="missing-id-xyz">

        <input id="f-placeholder-only" type="text" placeholder="Enter PIN hint">
      </form>
    `;

    const raw = collectDomSnapshotInPage();
    const snapshot = finalizeDomSnapshot(raw);
    const res = evaluateDomSnapshotChecks({
      pageId: 'page-1',
      snapshot,
      domainProfile: getDomainProfile('banking'),
      targetProfile: null,
      responseStatus: 200,
    });

    const byTarget = new Map(res.outcomes.map((o) => [o.target, o]));
    expect(byTarget.get('#f-for')?.status).toBe('PASS');
    expect(byTarget.get('#f-wrap')?.status).toBe('PASS');
    expect(byTarget.get('#f-aria')?.status).toBe('PASS');
    expect(byTarget.get('#f-labelledby')?.status).toBe('PASS');

    expect(byTarget.get('#f-broken-ref')?.status).toBe('FAIL');
    expect(byTarget.get('#f-broken-ref')?.category).toBe('DOMAIN_RULE_VIOLATION');

    expect(byTarget.get('#f-placeholder-only')?.status).toBe('FAIL');
    expect(byTarget.get('#f-placeholder-only')?.evidence.observed).toMatch(
      /Placeholder-only/i
    );
  });

  it('detects effective type-default submit buttons, external form associations, duplicate selectors, and restricted controls', () => {
    document.body.innerHTML = `
      <form id="internal-form" action="/submit" method="POST">
        <button id="default-submit">Save</button>
      </form>
      <form id="ext-form" action="/transfer" method="POST"></form>
      <button id="external-submit" form="ext-form">Confirm</button>
      <button id="safe-btn" type="button" data-testid="safe-dialog-btn">Open Help</button>
      <button type="button" data-testid="dup-btn">One</button>
      <button type="button" data-testid="dup-btn">Two</button>
      <button id="signout-btn" type="button">Sign out</button>
    `;

    const raw = collectDomSnapshotInPage();
    const snapshot = finalizeDomSnapshot(raw);
    const generic = getDomainProfile('generic');
    const target = getTargetProfile('local-fixture-generic')!;

    const defaultSubmit = snapshot.interactiveControls.find(
      (c) => c.selector === '#default-submit'
    )!;
    expect(defaultSubmit.effectiveType).toBe('submit');
    expect(defaultSubmit.isFormSubmitCandidate).toBe(true);
    expect(evaluateControlSafety(defaultSubmit, generic, target).status).toBe(
      'RESTRICTED'
    );

    const extSubmit = snapshot.interactiveControls.find(
      (c) => c.selector === '#external-submit'
    )!;
    expect(extSubmit.formId).toBe('ext-form');
    expect(extSubmit.isFormSubmitCandidate).toBe(true);
    expect(evaluateControlSafety(extSubmit, generic, target).status).toBe(
      'RESTRICTED'
    );

    const dupBtn = snapshot.interactiveControls.find(
      (c) => c.selector === '[data-testid="dup-btn"]'
    )!;
    expect(dupBtn.uniqueSelector).toBe(false);
    expect(dupBtn.matchCount).toBe(2);
    expect(evaluateControlSafety(dupBtn, generic, target).reasonCode).toBe(
      'ambiguous_selector'
    );

    const signoutBtn = snapshot.interactiveControls.find(
      (c) => c.selector === '#signout-btn'
    )!;
    expect(evaluateControlSafety(signoutBtn, generic, target).status).toBe(
      'RESTRICTED'
    );

    const safeBtn = snapshot.interactiveControls.find(
      (c) => c.selector === '[data-testid="safe-dialog-btn"]'
    )!;
    expect(evaluateControlSafety(safeBtn, generic, target).allowed).toBe(true);
  });

  it('validates e-commerce price tokens and treats $0.00 as valid while flagging NaN', () => {
    expect(isValidPriceToken('$0.00')).toBe(true);
    expect(isValidPriceToken('0')).toBe(true);
    expect(isValidPriceToken('Free')).toBe(true);
    expect(isValidPriceToken('$49.99')).toBe(true);
    expect(isValidPriceToken('NaN')).toBe(false);
    expect(isValidPriceToken('$NaN')).toBe(false);
    expect(isValidPriceToken('undefined')).toBe(false);
    expect(isValidPriceToken('')).toBe(false);
  });

  it('reports iframe and shadow DOM coverage limits explicitly', () => {
    document.body.innerHTML = `
      <iframe src="https://example.com/frame"></iframe>
      <div id="host"></div>
    `;
    const host = document.getElementById('host')!;
    host.attachShadow({ mode: 'open' });

    const raw = collectDomSnapshotInPage();
    const snapshot = finalizeDomSnapshot(raw);
    expect(snapshot.iframeCount).toBe(1);
    expect(snapshot.shadowRootCount).toBe(1);

    const res = evaluateDomSnapshotChecks({
      pageId: 'page-1',
      snapshot,
      domainProfile: getDomainProfile('generic'),
      targetProfile: null,
      responseStatus: 200,
    });
    expect(res.coverageEvents.some((e) => e.code === 'iframe_not_covered')).toBe(true);
    expect(res.coverageEvents.some((e) => e.code === 'shadow_dom_not_covered')).toBe(
      true
    );
  });
});
