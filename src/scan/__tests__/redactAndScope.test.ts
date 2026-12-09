import { describe, expect, it } from 'vitest';
import { clampScanBudgets, SCAN_SCHEMA_VERSION } from '../contracts';
import {
  createReadonlySeedTargetProfile,
  getTargetProfile,
  isApprovedOrigin,
  isDeniedRoute,
  matchApprovedRoute,
  matchesRoutePattern,
  matchTargetProfileForUrl,
} from '../profiles';
import {
  buildCanonicalCrawlKey,
  isSafeSourceLocation,
  parseFirstStackFrame,
  sanitizeCheckOutcome,
  sanitizeEvidenceText,
  sanitizeSourceLocation,
  sanitizeScanDisplayUrl,
  sanitizeScanRun,
  sanitizeSelector,
} from '../redact';
import { mergeDuplicateOutcomes } from '../checks/evaluators';
import type { CheckOutcome } from '../contracts';
import { validateScanRequest } from '../validate';

describe('scan redaction and scope rules', () => {
  it('strips credentials, queries, fragments, and sensitive path identifiers from display URLs', () => {
    expect(
      sanitizeScanDisplayUrl(
        'https://user:secret@shop.example.com/accounts/987654321?token=abc123&utm_source=x#top'
      )
    ).toBe('https://shop.example.com/accounts/:id');

    expect(
      sanitizeScanDisplayUrl(
        'https://bank.example.com/users/550e8400-e29b-41d4-a716-446655440000/profile'
      )
    ).toBe('https://bank.example.com/users/:id/profile');

    expect(
      sanitizeScanDisplayUrl('https://bank.example.com/reset/eyJhbGciOiJIUzI1NiJ9.abc.def')
    ).toBe('https://bank.example.com/reset/:token');

    expect(
      sanitizeScanDisplayUrl('https://shop.example.com/ecommerce/products/valid-item')
    ).toBe('https://shop.example.com/ecommerce/products/valid-item');
  });

  it('builds canonical crawl keys separately from display URLs while retaining only allowlisted query keys', () => {
    const k1 = buildCanonicalCrawlKey(
      'https://shop.example.com/ecommerce/search/?q=laptop&utm_medium=cpc&token=secret#results',
      { allowedQueryKeys: ['q', 'page'] }
    );
    const k2 = buildCanonicalCrawlKey(
      'https://shop.example.com/ecommerce/search?q=laptop&fbclid=999',
      { allowedQueryKeys: ['q', 'page'] }
    );
    expect(k1).toBe('https://shop.example.com/ecommerce/search?q=laptop');
    expect(k2).toBe(k1);

    const sensitiveSameName = buildCanonicalCrawlKey(
      'https://shop.example.com/search?token=secret&q=shoes',
      { allowedQueryKeys: ['token', 'q'] }
    );
    expect(sensitiveSameName).toBe('https://shop.example.com/search?q=shoes');
  });

  it('redacts sensitive tokens, emails, card numbers, and attribute values in evidence and selectors', () => {
    const raw =
      'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig failed for alice@example.com on https://app.test/accounts/123456?password=pw card 4111222233334444';
    const clean = sanitizeEvidenceText(raw, 240);
    expect(clean).not.toContain('payload');
    expect(clean).not.toContain('alice@example.com');
    expect(clean).not.toContain('password=pw');
    expect(clean).not.toContain('123456');
    expect(clean).not.toContain('4111222233334444');
    expect(clean).toContain('[redacted]');
    expect(clean).toContain('[redacted-email]');
    expect(clean).toContain('https://app.test/accounts/:id');

    const sel = sanitizeSelector('a[href="/reset?token=secret"][value="hunter2"]');
    expect(sel).not.toContain('secret');
    expect(sel).not.toContain('hunter2');
    expect(sel).toContain('[value="[redacted]"]');
  });

  it('enforces target origin, route patterns, and deny precedence over allow rules', () => {
    const target = getTargetProfile('local-fixture-generic')!;
    expect(isApprovedOrigin('http://127.0.0.1:4174', target)).toBe(true);
    expect(isApprovedOrigin('http://evil.example.com', target)).toBe(false);
    expect(matchesRoutePattern('/ecommerce/products/sku-1', '/ecommerce/products/:slug')).toBe(
      true
    );
    expect(matchApprovedRoute('/about', target)?.pageType).toBe('info');
    expect(isDeniedRoute('/admin/delete', target)).toBe(true);
    expect(matchApprovedRoute('/admin/delete', target)).toBeNull();

    // Even if a route matched a wildcard, deny patterns take precedence
    const customTarget = {
      ...target,
      approvedRoutes: [{ pattern: '/admin/*', pageType: 'admin' }],
      denyRoutePatterns: ['/admin/*'],
    };
    expect(matchApprovedRoute('/admin/users', customTarget)).toBeNull();

    expect(
      matchTargetProfileForUrl('http://127.0.0.1:4174/ecommerce/catalog', 'ecommerce')?.id
    ).toBe('local-fixture-ecommerce');

    const readonlyShop = createReadonlySeedTargetProfile(
      'https://www.amazon.in/dp/B09XS7JWHH',
      'ecommerce'
    )!;
    expect(isApprovedOrigin('https://www.amazon.in', readonlyShop)).toBe(true);
    expect(isApprovedOrigin('https://evil.example.com', readonlyShop)).toBe(false);
    expect(matchApprovedRoute('/dp/B09XS7JWHH', readonlyShop)).not.toBeNull();
    expect(matchApprovedRoute('/checkout', readonlyShop)).toBeNull();
    expect(matchApprovedRoute('/gp/cart/view.html', readonlyShop)).toBeNull();
    expect(matchApprovedRoute('/ap/signin', readonlyShop)).toBeNull();
    expect(readonlyShop.fixtureInteractions).toHaveLength(0);
  });

  it('validates scan requests and clamps budgets at execution boundary', () => {
    expect(validateScanRequest(null)).toBeNull();
    expect(
      validateScanRequest({
        requestId: 'req-1',
        mode: 'deep',
        targetUrl: '',
        domainProfileId: 'generic',
      })
    ).toBeNull();

    const parsed = validateScanRequest({
      requestId: 'req-2',
      mode: 'deep',
      targetUrl: 'http://127.0.0.1:4174/',
      domainProfileId: 'banking',
      maxPages: 999,
      maxDepth: 50,
    });
    expect(parsed).not.toBeNull();
    const clampedDeep = clampScanBudgets(parsed!);
    expect(clampedDeep.maxPages).toBe(15);
    expect(clampedDeep.maxDepth).toBe(4);

    const quickReq = validateScanRequest({
      requestId: 'req-3',
      mode: 'quick',
      targetUrl: 'http://127.0.0.1:4174/',
      domainProfileId: 'generic',
      quickPreset: 'page_plus_links',
      maxLinkProbes: 12,
    })!;
    expect(clampScanBudgets(quickReq).maxLinkProbes).toBe(4);
  });

  it('sanitizes full ScanRun objects before persistence or broadcast', () => {
    const run = sanitizeScanRun({
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-1',
      requestId: 'req-1',
      mode: 'quick',
      sanitizedTarget: 'https://user:pass@app.test/orders/987654?code=9999',
      origin: 'https://app.test',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'completed',
      sequence: 2,
      startedAt: 1000,
      updatedAt: 2000,
      deadlineAt: 6000,
      finishedAt: 2000,
      progress: {
        attemptedPages: 1,
        maxPages: 1,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Done token=secret123',
      },
      pages: [],
      coverageEvents: [],
    });

    expect(run.sanitizedTarget).toBe('https://app.test/orders/:id');
    expect(run.progress.currentCheck).not.toContain('secret123');
  });
});

describe('runtime error source locations', () => {
  it('parses the first http frame of a stack and ignores messages and non-http frames', () => {
    const stack = 'TypeError: secret-token-123 failed\n    at native code\n    at boom (http://127.0.0.1:4174/assets/app.js?v=token123:1:24)\n    at http://127.0.0.1:4174/other.js:9:9';
    expect(parseFirstStackFrame(stack)).toEqual({ url: 'http://127.0.0.1:4174/assets/app.js?v=token123', line: 1, column: 24 });
    expect(parseFirstStackFrame('Error: x\n    at http://h/a.js:5:18')).toMatchObject({ line: 5, column: 18 });
    expect(parseFirstStackFrame('')).toBeUndefined();
    expect(parseFirstStackFrame(undefined)).toBeUndefined();
  });

  it('shows a path for same-origin scripts, the origin for third parties, and drops queries', () => {
    const origin = 'http://127.0.0.1:4174';
    expect(sanitizeSourceLocation({ url: `${origin}/assets/app.js?v=token123#x`, line: 5, column: 18 }, origin)).toBe('at /assets/app.js:5:18');
    expect(sanitizeSourceLocation({ url: 'https://cdn.example.com/lib.js', line: 1, column: 2 }, origin)).toBe('at https://cdn.example.com/lib.js:1:2');
    expect(sanitizeSourceLocation({ url: `${origin}/a.js`, line: 0, column: 1 }, origin)).toBeUndefined();
    expect(sanitizeSourceLocation({ url: 'not a url', line: 1, column: 1 }, origin)).toBeUndefined();
  });

  const consoleOutcome = (detail?: string): CheckOutcome => ({
    id: 'p1:console-error:0', ruleId: 'runtime-console-error', checkType: 'RuntimeTelemetry', status: 'FAIL',
    category: 'CONSOLE_ERROR', severity: 'medium', pageId: 'p1', pageUrl: 'http://x/', target: '/',
    evidence: { expected: 'e', observed: 'Bearer abc secret message', ...(detail ? { detail } : {}) }, occurrenceCount: 1,
  });

  it('keeps only a strictly shaped location on console findings and never the page message', () => {
    const ok = sanitizeCheckOutcome(consoleOutcome('at /assets/app.js:5:18'));
    expect(ok.evidence.detail).toBe('at /assets/app.js:5:18');
    expect(ok.evidence.observed).toBe('Browser reported a console error');
    for (const bad of ['Bearer abc secret message', 'at /a.js?token=1:5:18', 'at /a.js:5', 'at /a.js:5:18 secret']) {
      expect(isSafeSourceLocation(bad)).toBe(false);
      expect(sanitizeCheckOutcome(consoleOutcome(bad)).evidence.detail).toBeUndefined();
    }
  });

  it('keeps findings from different source locations separate when merging duplicates', () => {
    const a = { ...consoleOutcome('at /a.js:1:1') };
    const merged = mergeDuplicateOutcomes([a, { ...a }, { ...consoleOutcome('at /b.js:2:2'), id: 'other' }]);
    expect(merged.map((o) => [o.evidence.detail, o.occurrenceCount])).toEqual([['at /a.js:1:1', 2], ['at /b.js:2:2', 1]]);
  });
});
