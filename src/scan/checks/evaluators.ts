import type {
  CheckOutcome,
  CoverageEvent,
  DomSnapshot,
  FixtureActionExecutionResult,
  PageResult,
  SnapshotInteractiveControl,
} from '../contracts';
import {
  matchesRoutePattern,
  type DomainProfile,
  type TargetProfile,
} from '../profiles';
import {
  sanitizeCheckOutcome,
  sanitizeCoverageEvent,
  sanitizeEvidenceText,
  sanitizeScanDisplayUrl,
} from '../redact';

function makeOutcomeId(
  pageId: string,
  ruleId: string,
  target: string,
  index: number
): string {
  return `${pageId}:${ruleId}:${index}:${target.slice(0, 24)}`;
}

export interface SnapshotEvaluationContext {
  pageId: string;
  snapshot: DomSnapshot;
  domainProfile: DomainProfile;
  targetProfile: TargetProfile | null;
  responseStatus?: number | null;
}

export interface SnapshotEvaluationResult {
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
}

export function isValidPriceToken(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return false;
  if (/\b(nan|undefined|null|infinity|error)\b/i.test(text)) return false;
  if (/^free$/i.test(text)) return true;
  // Matches $0.00, $19.99, €12.50, ₹499, £9, 0, 0.00, 129.95 USD
  return /^(?:[$€£₹]\s*)?\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*(?:USD|EUR|GBP|INR))?$/i.test(
    text
  );
}

export function evaluateImageLoaded(
  ctx: SnapshotEvaluationContext
): SnapshotEvaluationResult {
  const outcomes: CheckOutcome[] = [];
  const coverageEvents: CoverageEvent[] = [];
  const { pageId, snapshot, domainProfile, targetProfile } = ctx;
  const pageUrl = sanitizeScanDisplayUrl(snapshot.documentUrl);

  const requiredRules =
    targetProfile?.requiredImagesByRoute.filter((r) =>
      matchesRoutePattern(snapshot.pathname, r.routePattern)
    ) ?? [];

  const matchedRequiredSelectors = new Set<string>();

  snapshot.images.forEach((img, idx) => {
    const isRequiredProductImage = requiredRules.some(
      (r) => r.selector === img.selector
    );
    if (isRequiredProductImage) {
      matchedRequiredSelectors.add(img.selector);
    }

    if (!img.visible) return;

    if (!img.hasSrc) {
      if (isRequiredProductImage) {
        outcomes.push(
          sanitizeCheckOutcome({
            id: makeOutcomeId(pageId, 'image-loaded', img.selector, idx),
            ruleId: 'image-loaded',
            checkType: 'ImageLoaded',
            status: 'FAIL',
            category: 'BROKEN_IMAGE',
            severity: 'medium',
            pageId,
            pageUrl,
            target: img.selector,
            evidence: {
              expected: 'Required product image with valid source',
              observed: 'Image missing intended src attribute',
            },
            occurrenceCount: 1,
          })
        );
      } else {
        outcomes.push(
          sanitizeCheckOutcome({
            id: makeOutcomeId(pageId, 'image-loaded', img.selector, idx),
            ruleId: 'image-loaded',
            checkType: 'ImageLoaded',
            status: 'SKIPPED',
            pageId,
            pageUrl,
            target: img.selector,
            evidence: {
              observed: 'Placeholder image without intended src',
            },
            occurrenceCount: 1,
          })
        );
        coverageEvents.push(
          sanitizeCoverageEvent({
            code: 'placeholder_image',
            message: 'Skipped placeholder image without intended src',
            pageId,
            target: img.selector,
            count: 1,
          })
        );
      }
      return;
    }

    if (img.isLazyPending || !img.complete) {
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'image-loaded', img.selector, idx),
          ruleId: 'image-loaded',
          checkType: 'ImageLoaded',
          status: 'SKIPPED',
          pageId,
          pageUrl,
          target: img.selector,
          evidence: {
            observed: img.isLazyPending
              ? 'Offscreen or lazy-loaded image pending after observation window'
              : 'Image still pending at end of observation window',
          },
          occurrenceCount: 1,
        })
      );
      coverageEvents.push(
        sanitizeCoverageEvent({
          code: img.isLazyPending ? 'lazy_image_pending' : 'image_load_pending',
          message: img.isLazyPending
            ? 'Pending lazy-loaded image skipped after observation window'
            : 'Pending image skipped after observation window',
          pageId,
          target: img.selector,
          count: 1,
        })
      );
      return;
    }

    if (img.loadFailed || (img.complete && img.naturalWidth === 0)) {
      const severity = isRequiredProductImage
        ? 'medium'
        : domainProfile.severityDefaults.BROKEN_IMAGE;
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'image-loaded', img.selector, idx),
          ruleId: 'image-loaded',
          checkType: 'ImageLoaded',
          status: 'FAIL',
          category: 'BROKEN_IMAGE',
          severity,
          pageId,
          pageUrl,
          target: img.selector,
          evidence: {
            expected: 'Image loads with naturalWidth > 0',
            observed: `Broken image (naturalWidth=0) for ${img.srcSanitized || img.selector}`,
          },
          occurrenceCount: 1,
        })
      );
      return;
    }

    outcomes.push(
      sanitizeCheckOutcome({
        id: makeOutcomeId(pageId, 'image-loaded', img.selector, idx),
        ruleId: 'image-loaded',
        checkType: 'ImageLoaded',
        status: 'PASS',
        pageId,
        pageUrl,
        target: img.selector,
        evidence: {
          observed: `Image loaded (${img.naturalWidth}px wide)`,
        },
        occurrenceCount: 1,
      })
    );
  });

  for (const reqRule of requiredRules) {
    if (!matchedRequiredSelectors.has(reqRule.selector)) {
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'image-loaded-required', reqRule.selector, 0),
          ruleId: 'image-loaded',
          checkType: 'ImageLoaded',
          status: 'FAIL',
          category: 'BROKEN_IMAGE',
          severity: 'medium',
          pageId,
          pageUrl,
          target: reqRule.selector,
          evidence: {
            expected: reqRule.description,
            observed: 'Required image element not found on page',
          },
          occurrenceCount: 1,
        })
      );
    }
  }

  return { outcomes, coverageEvents };
}

export function evaluateElementLabelled(
  ctx: SnapshotEvaluationContext
): SnapshotEvaluationResult {
  const outcomes: CheckOutcome[] = [];
  const coverageEvents: CoverageEvent[] = [];
  const { pageId, snapshot, domainProfile } = ctx;
  const pageUrl = sanitizeScanDisplayUrl(snapshot.documentUrl);

  if (!domainProfile.requireFormLabels) {
    return { outcomes, coverageEvents };
  }

  snapshot.formControls.forEach((ctrl, idx) => {
    if (!ctrl.visible) return;
    const hasAccessibleLabel =
      ctrl.hasAssociatedLabel ||
      ctrl.hasAriaLabel ||
      ctrl.hasAriaLabelledByResolved;

    if (hasAccessibleLabel) {
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'form-input-labelled', ctrl.selector, idx),
          ruleId: 'form-input-labelled',
          checkType: 'ElementLabelled',
          status: 'PASS',
          pageId,
          pageUrl,
          target: ctrl.selector,
          evidence: {
            observed: `Labelled control (${ctrl.accessibleName || 'accessible name present'})`,
          },
          occurrenceCount: 1,
        })
      );
    } else {
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'form-input-labelled', ctrl.selector, idx),
          ruleId: 'form-input-labelled',
          checkType: 'ElementLabelled',
          status: 'FAIL',
          category: 'DOMAIN_RULE_VIOLATION',
          severity: domainProfile.severityDefaults.DOMAIN_RULE_VIOLATION,
          pageId,
          pageUrl,
          target: ctrl.selector,
          evidence: {
            expected: 'Associated <label>, aria-label, or resolved aria-labelledby',
            observed: ctrl.hasPlaceholderOnly
              ? 'Placeholder-only visible input is missing a required accessible label'
              : 'Visible form input has no accessible label',
          },
          occurrenceCount: 1,
        })
      );
    }
  });

  return { outcomes, coverageEvents };
}

export function evaluateDomainTextRules(
  ctx: SnapshotEvaluationContext
): SnapshotEvaluationResult {
  const outcomes: CheckOutcome[] = [];
  const coverageEvents: CoverageEvent[] = [];
  const { pageId, snapshot, domainProfile, targetProfile, responseStatus } = ctx;
  const pageUrl = sanitizeScanDisplayUrl(snapshot.documentUrl);

  // Soft 404 check (when page rendered with 200 or Quick DOM)
  if (
    domainProfile.checkIds.includes('soft-404-check') &&
    targetProfile &&
    (responseStatus === undefined || responseStatus === null || responseStatus === 200)
  ) {
    const matchedNotFoundMarker = snapshot.markers.find(
      (m) =>
        m.visible &&
        (targetProfile.soft404Markers.notFoundSelectors.includes(m.selector) ||
          targetProfile.soft404Markers.notFoundTextPatterns.some((pat) =>
            m.text.toLowerCase().includes(pat.toLowerCase())
          ))
    );

    if (matchedNotFoundMarker) {
      const confirmedSoft404 = responseStatus === 200;
      outcomes.push(
        sanitizeCheckOutcome({
          id: makeOutcomeId(pageId, 'soft-404-check', matchedNotFoundMarker.selector, 0),
          ruleId: 'soft-404-check',
          checkType: 'TextMatches',
          status: 'FAIL',
          category: confirmedSoft404 ? 'HTTP_ERROR' : 'DOMAIN_RULE_VIOLATION',
          severity: 'high',
          pageId,
          pageUrl,
          target: matchedNotFoundMarker.selector,
          evidence: {
            expected: 'Rendered route content without not-found marker',
            observed: confirmedSoft404
              ? 'Not-found marker detected on an HTTP 200 page'
              : 'Not-found marker detected. Document HTTP status unavailable',
            statusCode: responseStatus ?? undefined,
          },
          occurrenceCount: 1,
        })
      );
    } else if (targetProfile.soft404Markers.notFoundSelectors.length ||
        targetProfile.soft404Markers.notFoundTextPatterns.length) {
      outcomes.push({
        id: makeOutcomeId(pageId, 'soft-404-check', 'document', 0),
        ruleId: 'soft-404-check',
        checkType: 'TextMatches',
        status: 'PASS',
        pageId,
        pageUrl,
        target: 'document',
        evidence: {
          expected: 'Rendered content without configured not-found markers',
          observed: 'No configured not-found marker observed',
          statusCode: responseStatus ?? undefined,
        },
        occurrenceCount: 1,
      });
    }
  }

  // E-commerce price token check
  if (domainProfile.id === 'ecommerce' && targetProfile) {
    const matchingPriceRules = targetProfile.priceRulesByRoute.filter((r) =>
      matchesRoutePattern(snapshot.pathname, r.routePattern)
    );
    matchingPriceRules.forEach((rule, idx) => {
      const marker = snapshot.markers.find((m) => m.selector === rule.selector);
      if (!marker || !marker.visible) {
        outcomes.push(
          sanitizeCheckOutcome({
            id: makeOutcomeId(pageId, 'ecommerce-price-valid', rule.selector, idx),
            ruleId: 'ecommerce-price-valid',
            checkType: 'TextMatches',
            status: 'FAIL',
            category: 'DOMAIN_RULE_VIOLATION',
            severity: 'medium',
            pageId,
            pageUrl,
            target: rule.selector,
            evidence: {
              expected: 'Visible rendered product price',
              observed: 'Configured product price element missing or hidden',
            },
            occurrenceCount: 1,
          })
        );
        return;
      }

      if (isValidPriceToken(marker.text)) {
        outcomes.push(
          sanitizeCheckOutcome({
            id: makeOutcomeId(pageId, 'ecommerce-price-valid', rule.selector, idx),
            ruleId: 'ecommerce-price-valid',
            checkType: 'TextMatches',
            status: 'PASS',
            pageId,
            pageUrl,
            target: rule.selector,
            evidence: {
              expected: 'Valid price token',
              observed: `Valid price rendered (${marker.text})`,
            },
            occurrenceCount: 1,
          })
        );
      } else {
        outcomes.push(
          sanitizeCheckOutcome({
            id: makeOutcomeId(pageId, 'ecommerce-price-valid', rule.selector, idx),
            ruleId: 'ecommerce-price-valid',
            checkType: 'TextMatches',
            status: 'FAIL',
            category: 'DOMAIN_RULE_VIOLATION',
            severity: 'medium',
            pageId,
            pageUrl,
            target: rule.selector,
            evidence: {
              expected: 'Valid formatted price (e.g. $0.00 or $19.99)',
              observed: `Invalid price token rendered (${marker.text})`,
            },
            occurrenceCount: 1,
          })
        );
      }
    });
  }

  return { outcomes, coverageEvents };
}

export function evaluateControlSafety(
  control: SnapshotInteractiveControl,
  domainProfile: DomainProfile,
  targetProfile: TargetProfile | null
): { allowed: boolean; status: 'PASS' | 'SKIPPED' | 'RESTRICTED'; reasonCode?: CoverageEvent['code']; reason: string } {
  if (targetProfile?.denyControlSelectors.includes(control.selector)) {
    return {
      allowed: false,
      status: 'RESTRICTED',
      reasonCode: 'restricted_operation',
      reason: 'Control matched target deny list',
    };
  }

  if (control.isFormSubmitCandidate) {
    return {
      allowed: false,
      status: 'RESTRICTED',
      reasonCode: 'restricted_operation',
      reason: 'Form submit control restricted in automated scan',
    };
  }

  const fingerprint = [
    control.accessibleName,
    control.ariaLabel ?? '',
    control.dataAction ?? '',
    control.formAction ?? '',
    control.hrefPathname ?? '',
  ]
    .join(' ')
    .toLowerCase();

  const blockedConcept = domainProfile.blockedConcepts.find((kw) =>
    fingerprint.includes(kw.toLowerCase())
  );
  if (blockedConcept) {
    return {
      allowed: false,
      status: 'RESTRICTED',
      reasonCode: 'restricted_operation',
      reason: `Control matched restricted domain concept (${blockedConcept})`,
    };
  }

  if (!targetProfile) {
    return {
      allowed: false,
      status: 'SKIPPED',
      reasonCode: 'missing_target_rule',
      reason: 'No configured target rule for interaction',
    };
  }

  if (!control.uniqueSelector || control.matchCount !== 1) {
    return {
      allowed: false,
      status: 'SKIPPED',
      reasonCode: 'ambiguous_selector',
      reason: `Selector is not unique (matches=${control.matchCount})`,
    };
  }

  if (!control.visible || !control.enabled) {
    return {
      allowed: false,
      status: 'SKIPPED',
      reasonCode: 'detached_element',
      reason: !control.visible ? 'Control is not visible' : 'Control is disabled',
    };
  }

  return { allowed: true, status: 'PASS', reason: 'Control approved for fixture check' };
}

export function evaluateDomSnapshotChecks(
  ctx: SnapshotEvaluationContext
): SnapshotEvaluationResult {
  const outcomes: CheckOutcome[] = [];
  const coverageEvents: CoverageEvent[] = [];
  const { pageId, snapshot, domainProfile } = ctx;

  if (domainProfile.checkIds.includes('image-loaded')) {
    const res = evaluateImageLoaded(ctx);
    outcomes.push(...res.outcomes);
    coverageEvents.push(...res.coverageEvents);
  }

  if (domainProfile.checkIds.includes('form-input-labelled')) {
    const res = evaluateElementLabelled(ctx);
    outcomes.push(...res.outcomes);
    coverageEvents.push(...res.coverageEvents);
  }

  const textRes = evaluateDomainTextRules(ctx);
  outcomes.push(...textRes.outcomes);
  coverageEvents.push(...textRes.coverageEvents);

  if (snapshot.iframeCount > 0) {
    coverageEvents.push(
      sanitizeCoverageEvent({
        code: 'iframe_not_covered',
        message: `${snapshot.iframeCount} iframe(s) present; Quick/top-frame snapshot excludes embedded frames`,
        pageId,
        count: snapshot.iframeCount,
      })
    );
  }

  if (snapshot.shadowRootCount > 0) {
    coverageEvents.push(
      sanitizeCoverageEvent({
        code: 'shadow_dom_not_covered',
        message: `${snapshot.shadowRootCount} shadow root(s) detected; shadow DOM internals not traversed`,
        pageId,
        count: snapshot.shadowRootCount,
      })
    );
  }

  if (snapshot.timedOutInCollector) {
    coverageEvents.push(
      sanitizeCoverageEvent({
        code: 'deadline_exceeded',
        message: 'DOM snapshot collector hit budget deadline; partial page observations returned',
        pageId,
        count: 1,
      })
    );
  }
  const cappedObservations = Object.entries(snapshot.truncated)
    .filter(([, truncated]) => truncated)
    .map(([kind]) => ({
      links: 'links',
      images: 'images',
      formControls: 'form fields',
      interactiveControls: 'interactive controls',
    })[kind]);
  if (cappedObservations.length > 0) {
    coverageEvents.push({
      code: 'collection_limit',
      message: `The snapshot reached the collection limit for ${cappedObservations.join(', ')}`,
      pageId,
      count: cappedObservations.length,
    });
  }

  return { outcomes, coverageEvents };
}

export function buildOutcomeFromFixtureAction(
  pageId: string,
  pageUrl: string,
  ruleId: string,
  result: FixtureActionExecutionResult,
  domainProfile: DomainProfile
): { outcome: CheckOutcome; coverageEvent?: CoverageEvent } {
  const cleanUrl = sanitizeScanDisplayUrl(pageUrl);

  if (result.status === 'PASS') {
    return {
      outcome: sanitizeCheckOutcome({
        id: makeOutcomeId(pageId, 'expected-ui-state', ruleId, 0),
        ruleId: `expected-ui-state:${ruleId}`,
        checkType: 'ExpectedUiState',
        status: 'PASS',
        pageId,
        pageUrl: cleanUrl,
        target: result.sanitizedTarget,
        evidence: {
          expected: result.expected,
          observed: result.observed,
          method: result.method,
        },
        occurrenceCount: 1,
      }),
    };
  }

  if (result.status === 'FAIL') {
    return {
      outcome: sanitizeCheckOutcome({
        id: makeOutcomeId(pageId, 'expected-ui-state', ruleId, 0),
        ruleId: `expected-ui-state:${ruleId}`,
        checkType: 'ExpectedUiState',
        status: 'FAIL',
        category: 'DEAD_BUTTON',
        severity: domainProfile.severityDefaults.DEAD_BUTTON,
        pageId,
        pageUrl: cleanUrl,
        target: result.sanitizedTarget,
        evidence: {
          expected: result.expected,
          observed: result.observed,
          method: result.method,
        },
        occurrenceCount: 1,
      }),
    };
  }

  const coverageEvent = sanitizeCoverageEvent({
    code:
      result.reasonCode ??
      (result.status === 'RESTRICTED' ? 'restricted_operation' : 'unconfigured_control'),
    message: sanitizeEvidenceText(result.observed, 140),
    pageId,
    target: result.sanitizedTarget,
    count: 1,
  });

  return {
    outcome: sanitizeCheckOutcome({
      id: makeOutcomeId(pageId, 'expected-ui-state', ruleId, 0),
      ruleId: `expected-ui-state:${ruleId}`,
      checkType: 'ExpectedUiState',
      status: result.status,
      pageId,
      pageUrl: cleanUrl,
      target: result.sanitizedTarget,
      evidence: {
        expected: result.expected,
        observed: result.observed,
        method: result.method,
      },
      occurrenceCount: 1,
    }),
    coverageEvent,
  };
}

export function mergeDuplicateOutcomes(outcomes: CheckOutcome[]): CheckOutcome[] {
  const map = new Map<string, CheckOutcome>();
  for (const outcome of outcomes) {
    const key = [
      outcome.pageId,
      outcome.ruleId,
      outcome.status,
      outcome.category ?? '',
      outcome.target,
      outcome.evidence.observed ?? '',
      outcome.evidence.detail ?? '',
    ].join('|');
    const existing = map.get(key);
    if (existing) {
      existing.occurrenceCount += outcome.occurrenceCount;
    } else {
      map.set(key, { ...outcome });
    }
  }
  return Array.from(map.values());
}

export function aggregatePageCoverage(pages: PageResult[], topLevel: CoverageEvent[]): CoverageEvent[] {
  const map = new Map<string, CoverageEvent>();
  const add = (ev: CoverageEvent) => {
    const clean = sanitizeCoverageEvent(ev);
    const key = `${clean.code}|${clean.message}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += clean.count;
    } else {
      map.set(key, { ...clean });
    }
  };
  for (const ev of topLevel) add(ev);
  for (const p of pages) {
    for (const ev of p.coverageEvents) add(ev);
  }
  return Array.from(map.values());
}
