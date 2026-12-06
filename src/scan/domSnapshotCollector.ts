import type {
  ExpectedUiEffect,
  FixtureActionExecutionResult,
  FixtureActionRule,
  SnapshotCollectorOptions,
} from './contracts';

export interface RawSnapshotLink {
  href: string;
  text: string;
  selector: string;
  isDownloadOrAction: boolean;
}

export interface RawSnapshotImage {
  selector: string;
  alt: string;
  hasSrc: boolean;
  rawSrc: string;
  visible: boolean;
  complete: boolean;
  naturalWidth: number;
  loadingAttr: string;
  isLazyPending: boolean;
  loadFailed: boolean;
  role: string | null;
}

export interface RawSnapshotFormControl {
  selector: string;
  tagName: string;
  inputType: string;
  role: string | null;
  visible: boolean;
  disabled: boolean;
  required: boolean;
  ariaRequired: boolean;
  hasAssociatedLabel: boolean;
  hasAriaLabel: boolean;
  hasAriaLabelledByResolved: boolean;
  hasPlaceholderOnly: boolean;
  accessibleName: string;
  validationMessageVisible: string | null;
  autocomplete: string | null;
}

export interface RawSnapshotInteractiveControl {
  selector: string;
  tagName: string;
  role: string | null;
  effectiveType: string;
  accessibleName: string;
  ariaLabel: string | null;
  dataAction: string | null;
  formId: string | null;
  formAction: string | null;
  rawHref: string | null;
  hasHref: boolean;
  visible: boolean;
  enabled: boolean;
  uniqueSelector: boolean;
  matchCount: number;
  isFormSubmitCandidate: boolean;
}

export interface RawSnapshotMarker {
  selector: string;
  text: string;
  visible: boolean;
}

export interface RawDomSnapshot {
  capturedAt: number;
  isTopFrame: boolean;
  rawDocumentUrl: string;
  baseURI: string;
  origin: string;
  pathname: string;
  title: string;
  iframeCount: number;
  shadowRootCount: number;
  links: RawSnapshotLink[];
  images: RawSnapshotImage[];
  formControls: RawSnapshotFormControl[];
  interactiveControls: RawSnapshotInteractiveControl[];
  markers: RawSnapshotMarker[];
  truncated: {
    links: boolean;
    images: boolean;
    formControls: boolean;
    interactiveControls: boolean;
  };
  timedOutInCollector: boolean;
}

/**
 * Self-contained DOM collector safe for direct execution in content scripts
 * AND serialization via Playwright `page.evaluate(collectDomSnapshotInPage, opts)`.
 * Keep all helpers nested inside so bundlers never create closure dependencies.
 */
export function collectDomSnapshotInPage(
  options: SnapshotCollectorOptions = {}
): RawDomSnapshot {
  const startedAt = Date.now();
  const budgetMs = Math.max(200, Math.min(options.budgetMs ?? 2400, 4500));
  const deadlineAt = startedAt + budgetMs;

  const maxLinks = options.maxLinks ?? 80;
  const maxImages = options.maxImages ?? 60;
  const maxFormControls = options.maxFormControls ?? 60;
  const maxInteractiveControls = options.maxInteractiveControls ?? 80;
  const maxMarkers = options.maxMarkers ?? 40;

  let isTopFrame = true;
  try {
    isTopFrame = window.self === window.top;
  } catch {
    isTopFrame = false;
  }

  const cssEscape = (val: string): string => {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(val);
    }
    return val.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  };

  const isStableId = (id: string): boolean => {
    if (!id) return false;
    if (id.startsWith(':') || id.includes(':r')) return false;
    if (/^(ember|yui_|ext-gen|mui-|radix-)/i.test(id)) return false;
    if (/\d{4,}/.test(id)) return false;
    if (/[a-f0-9]{8,}/i.test(id)) return false;
    return true;
  };

  const buildSelectorInfo = (
    el: Element
  ): { selector: string; uniqueSelector: boolean; matchCount: number } => {
    const testId = el.getAttribute('data-testid');
    if (testId) {
      const sel = `[data-testid="${cssEscape(testId)}"]`;
      try {
        const count = document.querySelectorAll(sel).length;
        if (count === 1) {
          return { selector: sel, uniqueSelector: true, matchCount: 1 };
        }
        return { selector: sel, uniqueSelector: false, matchCount: count };
      } catch {
        // Fallback below
      }
    }

    const id = el.getAttribute('id');
    if (id && isStableId(id)) {
      const sel = `#${cssEscape(id)}`;
      try {
        const count = document.querySelectorAll(sel).length;
        if (count === 1) {
          return { selector: sel, uniqueSelector: true, matchCount: 1 };
        }
      } catch {
        // Fallback below
      }
    }

    const tag = el.tagName.toLowerCase();
    const parts: string[] = [];
    let current: Element | null = el;
    let steps = 0;
    while (current && current.nodeType === 1 && current.tagName.toLowerCase() !== 'html' && steps < 6) {
      const curTag = current.tagName.toLowerCase();
      const curId = current.getAttribute('id');
      if (curId && isStableId(curId)) {
        try {
          if (document.querySelectorAll(`#${cssEscape(curId)}`).length === 1) {
            parts.unshift(`#${cssEscape(curId)}`);
            break;
          }
        } catch {
          // Continue
        }
      }
      const parent: Element | null = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (c) => c.tagName.toLowerCase() === curTag
        );
        if (siblings.length > 1) {
          parts.unshift(`${curTag}:nth-of-type(${siblings.indexOf(current) + 1})`);
        } else {
          parts.unshift(curTag);
        }
      } else {
        parts.unshift(curTag);
      }
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length === 1) {
          return { selector: candidate, uniqueSelector: true, matchCount: 1 };
        }
      } catch {
        // Continue
      }
      current = parent;
      steps += 1;
    }

    const fallback = parts.length > 0 ? parts.join(' > ') : tag;
    let count = 1;
    try {
      count = Math.max(1, document.querySelectorAll(fallback).length);
    } catch {
      count = 1;
    }
    return {
      selector: fallback,
      uniqueSelector: count === 1,
      matchCount: count,
    };
  };

  const docRootRect = document.documentElement
    ? document.documentElement.getBoundingClientRect()
    : { width: 0, height: 0 };
  const hasLayoutEngine = docRootRect.width > 0 || docRootRect.height > 0;

  const isCssVisible = (el: Element): boolean => {
    let cur: Element | null = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute('hidden')) return false;
      if (cur.getAttribute('aria-hidden') === 'true') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
        return false;
      }
      cur = cur.parentElement;
    }
    return true;
  };

  const isElementVisible = (el: Element, allowZeroBoxForBrokenImg = false): boolean => {
    if (!isCssVisible(el)) return false;
    if (!hasLayoutEngine || allowZeroBoxForBrokenImg) return true;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const getCleanText = (node: Element | null): string => {
    if (!node) return '';
    return (node.textContent || '').replace(/\s+/g, ' ').trim();
  };

  const resolveLabelledBy = (el: Element): string => {
    const raw = (el.getAttribute('aria-labelledby') || '').trim();
    if (!raw) return '';
    const ids = raw.split(/\s+/);
    const pieces: string[] = [];
    for (const refId of ids) {
      if (!refId) continue;
      const target = document.getElementById(refId);
      if (!target) continue;
      const aria = (target.getAttribute('aria-label') || '').trim();
      const txt = aria || getCleanText(target);
      if (txt) pieces.push(txt);
    }
    return pieces.join(' ').trim();
  };

  const resolveAssociatedLabelText = (el: Element): string => {
    const labelsProp = (el as HTMLInputElement).labels;
    if (labelsProp && labelsProp.length > 0) {
      for (const lbl of Array.from(labelsProp)) {
        const clone = lbl.cloneNode(true) as Element;
        clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
        const txt = (
          clone.getAttribute('aria-label') ||
          clone.textContent ||
          clone.querySelector('img[alt]')?.getAttribute('alt') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (txt) return txt;
      }
    }

    const id = el.getAttribute('id');
    if (id) {
      try {
        const labels = document.querySelectorAll(`label[for="${cssEscape(id)}"]`);
        for (const lbl of Array.from(labels)) {
          const txt = (
            lbl.getAttribute('aria-label') ||
            lbl.textContent ||
            lbl.querySelector('img[alt]')?.getAttribute('alt') ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim();
          if (txt) return txt;
        }
      } catch {
        // Ignore invalid selector
      }
    }

    const wrappingLabel = el.closest('label');
    if (wrappingLabel) {
      const clone = wrappingLabel.cloneNode(true) as Element;
      clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
      const txt = (
        clone.getAttribute('aria-label') ||
        clone.textContent ||
        clone.querySelector('img[alt]')?.getAttribute('alt') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (txt) return txt;
    }

    return '';
  };

  let timedOutInCollector = false;
  const checkTimedOut = (): boolean => {
    if (Date.now() > deadlineAt) {
      timedOutInCollector = true;
      return true;
    }
    return false;
  };

  const iframeCount = document.querySelectorAll('iframe, frame').length;
  let shadowRootCount = 0;
  const allNodes = document.querySelectorAll('*');
  const shadowScanLimit = Math.min(allNodes.length, 400);
  for (let i = 0; i < shadowScanLimit; i += 1) {
    if ((allNodes[i] as HTMLElement).shadowRoot) {
      shadowRootCount += 1;
    }
  }

  // 1. Collect links
  const links: RawSnapshotLink[] = [];
  let truncatedLinks = false;
  const anchorNodes = document.querySelectorAll('a[href]');
  for (const anchor of Array.from(anchorNodes)) {
    if (checkTimedOut()) break;
    if (links.length >= maxLinks) {
      truncatedLinks = true;
      break;
    }
    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#')) continue;
    const isDownloadOrAction =
      anchor.hasAttribute('download') ||
      /\b(logout|signout|sign-out|delete|remove|download|export)\b/i.test(
        `${rawHref} ${getCleanText(anchor)}`
      ) ||
      /\.(pdf|zip|csv|xlsx|docx|exe|dmg|pkg)(\?|#|$)/i.test(rawHref);
    const selInfo = buildSelectorInfo(anchor);
    links.push({
      href: rawHref,
      text: getCleanText(anchor).slice(0, 80),
      selector: selInfo.selector,
      isDownloadOrAction,
    });
  }

  // 2. Collect images
  const images: RawSnapshotImage[] = [];
  let truncatedImages = false;
  const imgNodes = document.querySelectorAll('img');
  const viewportH = window.innerHeight || 0;
  const viewportW = window.innerWidth || 0;
  for (const img of Array.from(imgNodes)) {
    if (checkTimedOut()) break;
    if (images.length >= maxImages) {
      truncatedImages = true;
      break;
    }
    const rawSrcAttr = (img.getAttribute('src') || '').trim();
    const srcsetAttr = (img.getAttribute('srcset') || '').trim();
    const hasSrc = Boolean(
      (rawSrcAttr && rawSrcAttr !== '#' && !rawSrcAttr.startsWith('about:')) ||
        srcsetAttr
    );
    const loadingAttr = (img.getAttribute('loading') || '').toLowerCase();
    const rect = img.getBoundingClientRect();
    const offscreen =
      hasLayoutEngine &&
      viewportH > 0 &&
      (rect.bottom < -50 ||
        rect.top > viewportH + 50 ||
        rect.right < -50 ||
        rect.left > viewportW + 50);

    const complete = Boolean(img.complete);
    const naturalWidth = Number(img.naturalWidth || 0);
    const isLazyPending = Boolean(
      hasSrc && !complete && (loadingAttr === 'lazy' || offscreen)
    );
    const visible = isElementVisible(img, true);
    const loadFailed = Boolean(
      hasSrc && complete && naturalWidth === 0 && !isLazyPending
    );
    const selInfo = buildSelectorInfo(img);

    images.push({
      selector: selInfo.selector,
      alt: (img.getAttribute('alt') || '').trim().slice(0, 80),
      hasSrc,
      rawSrc: rawSrcAttr || img.currentSrc || '',
      visible,
      complete,
      naturalWidth,
      loadingAttr,
      isLazyPending,
      loadFailed,
      role: img.getAttribute('role'),
    });
  }

  // 3. Collect form controls (excluding hidden & button-only inputs)
  const formControls: RawSnapshotFormControl[] = [];
  let truncatedFormControls = false;
  const formNodes = document.querySelectorAll(
    'input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"], [role="checkbox"], [role="radio"], [role="switch"]'
  );
  for (const ctrl of Array.from(formNodes)) {
    if (checkTimedOut()) break;
    if (formControls.length >= maxFormControls) {
      truncatedFormControls = true;
      break;
    }
    const tag = ctrl.tagName.toLowerCase();
    const inputType =
      tag === 'input'
        ? ((ctrl as HTMLInputElement).type || 'text').toLowerCase()
        : tag;

    if (
      tag === 'input' &&
      (inputType === 'hidden' ||
        inputType === 'submit' ||
        inputType === 'button' ||
        inputType === 'reset' ||
        inputType === 'image')
    ) {
      continue;
    }

    const visible = isElementVisible(ctrl);
    const disabled =
      ctrl.hasAttribute('disabled') || ctrl.getAttribute('aria-disabled') === 'true';
    const ariaLabelText = (ctrl.getAttribute('aria-label') || '').trim();
    const labelledByText = resolveLabelledBy(ctrl);
    const associatedLabelText = resolveAssociatedLabelText(ctrl);
    const placeholderText = (ctrl.getAttribute('placeholder') || '').trim();

    const hasAriaLabel = ariaLabelText.length > 0;
    const hasAriaLabelledByResolved = labelledByText.length > 0;
    const hasAssociatedLabel = associatedLabelText.length > 0;
    const hasPlaceholderOnly =
      !hasAssociatedLabel &&
      !hasAriaLabel &&
      !hasAriaLabelledByResolved &&
      placeholderText.length > 0;

    const accessibleName = (
      ariaLabelText ||
      labelledByText ||
      associatedLabelText
    ).slice(0, 80);

    let validationMessageVisible: string | null = null;
    const errMsgId = (ctrl.getAttribute('aria-errormessage') || '').trim();
    if (errMsgId) {
      const errNode = document.getElementById(errMsgId);
      if (errNode && isElementVisible(errNode)) {
        validationMessageVisible = getCleanText(errNode).slice(0, 100) || null;
      }
    }
    if (!validationMessageVisible && ctrl.getAttribute('aria-invalid') === 'true') {
      const descId = (ctrl.getAttribute('aria-describedby') || '').trim().split(/\s+/)[0];
      if (descId) {
        const descNode = document.getElementById(descId);
        if (descNode && isElementVisible(descNode)) {
          validationMessageVisible = getCleanText(descNode).slice(0, 100) || null;
        }
      }
    }

    const selInfo = buildSelectorInfo(ctrl);
    formControls.push({
      selector: selInfo.selector,
      tagName: tag,
      inputType,
      role: ctrl.getAttribute('role'),
      visible,
      disabled,
      required: ctrl.hasAttribute('required'),
      ariaRequired: ctrl.getAttribute('aria-required') === 'true',
      hasAssociatedLabel,
      hasAriaLabel,
      hasAriaLabelledByResolved,
      hasPlaceholderOnly,
      accessibleName,
      validationMessageVisible,
      autocomplete: ctrl.getAttribute('autocomplete'),
    });
  }

  // 4. Collect interactive controls
  const interactiveControls: RawSnapshotInteractiveControl[] = [];
  let truncatedInteractive = false;
  const controlNodes = document.querySelectorAll(
    'button, a[href], input[type="submit"], input[type="button"], input[type="reset"], input[type="image"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], summary'
  );
  for (const ctrl of Array.from(controlNodes)) {
    if (checkTimedOut()) break;
    if (interactiveControls.length >= maxInteractiveControls) {
      truncatedInteractive = true;
      break;
    }
    const tag = ctrl.tagName.toLowerCase();
    const role =
      ctrl.getAttribute('role') ||
      (tag === 'button'
        ? 'button'
        : tag === 'a' && ctrl.hasAttribute('href')
          ? 'link'
          : tag === 'input'
            ? 'button'
            : null);

    let effectiveType = role || tag;
    if (tag === 'button') {
      effectiveType = (ctrl.getAttribute('type') || 'submit').toLowerCase();
    } else if (tag === 'input') {
      effectiveType = ((ctrl as HTMLInputElement).type || 'text').toLowerCase();
    } else if (tag === 'a') {
      effectiveType = 'link';
    }

    const formAttr = ctrl.getAttribute('form');
    const resolvedForm =
      (ctrl as HTMLButtonElement).form ||
      ctrl.closest('form') ||
      (formAttr ? document.getElementById(formAttr) : null);
    const formId =
      formAttr || (resolvedForm ? resolvedForm.getAttribute('id') : null) || null;
    const formAction =
      ctrl.getAttribute('formaction') ||
      (resolvedForm ? resolvedForm.getAttribute('action') : null) ||
      null;
    const hasAssociatedForm = Boolean(resolvedForm || formAttr);
    const isFormSubmitCandidate = Boolean(
      (tag === 'button' && effectiveType === 'submit' && hasAssociatedForm) ||
        (tag === 'input' &&
          (effectiveType === 'submit' || effectiveType === 'image') &&
          hasAssociatedForm) ||
        ctrl.hasAttribute('formaction')
    );

    const ariaLabel = ctrl.getAttribute('aria-label');
    const labelledBy = resolveLabelledBy(ctrl);
    const rawValue =
      tag === 'input' ? (ctrl as HTMLInputElement).value?.trim() || '' : '';
    const altText = ctrl.querySelector('img[alt]')?.getAttribute('alt')?.trim() || '';
    const accessibleName = (
      ariaLabel?.trim() ||
      labelledBy ||
      getCleanText(ctrl) ||
      rawValue ||
      altText
    ).slice(0, 80);

    const visible = isElementVisible(ctrl);
    const enabled =
      !ctrl.hasAttribute('disabled') && ctrl.getAttribute('aria-disabled') !== 'true';
    const selInfo = buildSelectorInfo(ctrl);

    interactiveControls.push({
      selector: selInfo.selector,
      tagName: tag,
      role,
      effectiveType,
      accessibleName,
      ariaLabel: ariaLabel ? ariaLabel.trim().slice(0, 80) : null,
      dataAction: ctrl.getAttribute('data-action'),
      formId,
      formAction,
      rawHref: tag === 'a' ? ctrl.getAttribute('href') : null,
      hasHref: tag === 'a' && ctrl.hasAttribute('href'),
      visible,
      enabled,
      uniqueSelector: selInfo.uniqueSelector,
      matchCount: selInfo.matchCount,
      isFormSubmitCandidate,
    });
  }

  // 5. Collect semantic/domain markers
  const markers: RawSnapshotMarker[] = [];
  const defaultMarkerSelectors = [
    'h1',
    '[data-testid*="price"]',
    '[data-testid*="not-found"]',
    '[data-testid*="empty"]',
    '[data-testid*="search-result"]',
    '[data-testid*="product"]',
    '[role="alert"]',
    '[role="dialog"]',
    'dialog[open]',
  ];
  const combinedSelectors = Array.from(
    new Set([...defaultMarkerSelectors, ...(options.markerSelectors ?? [])])
  );
  const seenMarkerEls = new Set<Element>();
  for (const sel of combinedSelectors) {
    if (checkTimedOut() || markers.length >= maxMarkers) break;
    let nodes: NodeListOf<Element>;
    try {
      nodes = document.querySelectorAll(sel);
    } catch {
      continue;
    }
    for (const node of Array.from(nodes)) {
      if (markers.length >= maxMarkers) break;
      if (seenMarkerEls.has(node)) continue;
      seenMarkerEls.add(node);
      markers.push({
        selector: buildSelectorInfo(node).selector,
        text: getCleanText(node).slice(0, 120),
        visible: isElementVisible(node),
      });
    }
  }

  return {
    capturedAt: Date.now(),
    isTopFrame,
    rawDocumentUrl: window.location.href,
    baseURI: document.baseURI || window.location.href,
    origin: window.location.origin,
    pathname: window.location.pathname || '/',
    title: (document.title || '').slice(0, 120),
    iframeCount,
    shadowRootCount,
    links,
    images,
    formControls,
    interactiveControls,
    markers,
    truncated: {
      links: truncatedLinks,
      images: truncatedImages,
      formControls: truncatedFormControls,
      interactiveControls: truncatedInteractive,
    },
    timedOutInCollector,
  };
}

export interface FixtureActionEvaluationArgs {
  rule: FixtureActionRule;
  expectedPathname: string;
  blockedConcepts: string[];
  denySelectors: string[];
  budgetMs: number;
}

/**
 * Self-contained DOM fixture check for Quick mode (DOM activation).
 * Verifies exact route, unique visible enabled element, non-submit & non-denied control,
 * invokes DOM click, and waits boundedly for expected UI transition.
 */
export async function executeFixtureActionInPage(
  args: FixtureActionEvaluationArgs
): Promise<FixtureActionExecutionResult> {
  const { rule, expectedPathname, blockedConcepts, denySelectors, budgetMs } = args;
  const deadlineAt = Date.now() + Math.max(150, Math.min(budgetMs, 2000));

  let isTopFrame = true;
  try {
    isTopFrame = window.self === window.top;
  } catch {
    isTopFrame = false;
  }

  const formatExpected = (eff: ExpectedUiEffect): string => {
    if (eff.type === 'visible') return `Element ${eff.selector} becomes visible`;
    if (eff.type === 'attribute') return `${eff.selector}[${eff.attr}="${eff.value}"]`;
    if (eff.type === 'text_contains') return `${eff.selector} contains "${eff.text}"`;
    return `Route changes to ${eff.pathname}`;
  };
  const expectedText = formatExpected(rule.expectedEffect);

  if (!isTopFrame) {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'frame_mismatch',
      method: 'DOM activation',
      expected: expectedText,
      observed: 'Snapshot was not in top frame',
      sanitizedTarget: rule.controlSelector,
    };
  }

  if ((window.location.pathname || '/') !== expectedPathname) {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'tab_navigated',
      method: 'DOM activation',
      expected: expectedText,
      observed: 'Page route changed before control check',
      sanitizedTarget: rule.controlSelector,
    };
  }

  for (const denySel of denySelectors) {
    if (denySel === rule.controlSelector) {
      return {
        executed: false,
        passed: false,
        status: 'RESTRICTED',
        reasonCode: 'restricted_operation',
        method: 'DOM activation',
        expected: expectedText,
        observed: 'Control matched target deny rule',
        sanitizedTarget: rule.controlSelector,
      };
    }
  }

  let matches: Element[] = [];
  try {
    matches = Array.from(document.querySelectorAll(rule.controlSelector));
  } catch {
    matches = [];
  }

  if (matches.length === 0) {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'detached_element',
      method: 'DOM activation',
      expected: expectedText,
      observed: 'Target control not found on page',
      sanitizedTarget: rule.controlSelector,
    };
  }

  if (matches.length !== 1) {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'ambiguous_selector',
      method: 'DOM activation',
      expected: expectedText,
      observed: `Selector matched ${matches.length} elements (expected unique match)`,
      sanitizedTarget: rule.controlSelector,
    };
  }

  const el = matches[0]!;

  // Visibility & enabled revalidation
  const isVisible = (node: Element): boolean => {
    let cur: Element | null = node;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true') {
        return false;
      }
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
        return false;
      }
      cur = cur.parentElement;
    }
    const rootRect = document.documentElement.getBoundingClientRect();
    if (rootRect.width > 0 || rootRect.height > 0) {
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    return true;
  };

  if (!isVisible(el)) {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'detached_element',
      method: 'DOM activation',
      expected: expectedText,
      observed: 'Control is hidden',
      sanitizedTarget: rule.controlSelector,
    };
  }

  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return {
      executed: false,
      passed: false,
      status: 'SKIPPED',
      reasonCode: 'detached_element',
      method: 'DOM activation',
      expected: expectedText,
      observed: 'Control is disabled',
      sanitizedTarget: rule.controlSelector,
    };
  }

  // Revalidate control safety metadata immediately before activation
  const tag = el.tagName.toLowerCase();
  const effectiveType =
    tag === 'button'
      ? (el.getAttribute('type') || 'submit').toLowerCase()
      : tag === 'input'
        ? ((el as HTMLInputElement).type || 'text').toLowerCase()
        : el.getAttribute('role') || tag;

  const formAttr = el.getAttribute('form');
  const hasAssociatedForm = Boolean(
    (el as HTMLButtonElement).form ||
      el.closest('form') ||
      (formAttr ? document.getElementById(formAttr) : null) ||
      formAttr
  );
  const isFormSubmit =
    (tag === 'button' && effectiveType === 'submit' && hasAssociatedForm) ||
    (tag === 'input' &&
      (effectiveType === 'submit' || effectiveType === 'image') &&
      hasAssociatedForm) ||
    el.hasAttribute('formaction');

  const controlFingerprint = [
    el.getAttribute('aria-label') || '',
    el.textContent || '',
    el.getAttribute('data-action') || '',
    el.getAttribute('formaction') || '',
    el.getAttribute('href') || '',
  ]
    .join(' ')
    .toLowerCase();

  const matchesBlockedConcept = blockedConcepts.some((kw) =>
    controlFingerprint.includes(kw.toLowerCase())
  );

  if (isFormSubmit || matchesBlockedConcept) {
    return {
      executed: false,
      passed: false,
      status: 'RESTRICTED',
      reasonCode: 'restricted_operation',
      method: 'DOM activation',
      expected: expectedText,
      observed: isFormSubmit
        ? 'Blocked form-submitting control'
        : 'Blocked restricted domain action',
      sanitizedTarget: rule.controlSelector,
    };
  }

  // Check expected effect evaluator
  const checkEffect = (): boolean => {
    const eff = rule.expectedEffect;
    if (eff.type === 'route') {
      return (window.location.pathname || '/') === eff.pathname;
    }
    const target = document.querySelector(eff.selector);
    if (!target) return false;
    if (eff.type === 'visible') {
      if (target.tagName.toLowerCase() === 'dialog' && !target.hasAttribute('open')) {
        return false;
      }
      return isVisible(target);
    }
    if (eff.type === 'attribute') {
      return target.getAttribute(eff.attr) === eff.value;
    }
    if (eff.type === 'text_contains') {
      return (target.textContent || '').includes(eff.text);
    }
    return false;
  };

  (el as HTMLElement).click();

  while (Date.now() < deadlineAt) {
    if (checkEffect()) {
      return {
        executed: true,
        passed: true,
        status: 'PASS',
        method: 'DOM activation',
        expected: expectedText,
        observed: 'Expected UI transition occurred',
        sanitizedTarget: rule.controlSelector,
      };
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  const finalMatched = checkEffect();
  return {
    executed: true,
    passed: finalMatched,
    status: finalMatched ? 'PASS' : 'FAIL',
    method: 'DOM activation',
    expected: expectedText,
    observed: finalMatched
      ? 'Expected UI transition occurred'
      : 'Control clicked but expected UI transition did not appear',
    sanitizedTarget: rule.controlSelector,
  };
}
