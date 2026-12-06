import {
  SCAN_SCHEMA_VERSION,
  type DomSnapshot,
  type SnapshotImage,
  type SnapshotInteractiveControl,
  type SnapshotLink,
  type SnapshotTextMarker,
  type SnapshotFormControl,
} from './contracts';
import type { RawDomSnapshot } from './domSnapshotCollector';
import {
  hasEmbeddedCredentials,
  isSupportedHttpUrl,
  sanitizeEvidenceText,
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
  sanitizeSelector,
} from './redact';

export function finalizeDomSnapshot(raw: RawDomSnapshot): DomSnapshot {
  const safeOrigin = isSupportedHttpUrl(raw.rawDocumentUrl)
    ? new URL(raw.rawDocumentUrl).origin
    : raw.origin;

  const links: SnapshotLink[] = [];
  const probeCandidateSet = new Set<string>();

  for (const rawLink of raw.links) {
    let resolvedUrl: URL | null = null;
    try {
      resolvedUrl = new URL(rawLink.href, raw.baseURI || raw.rawDocumentUrl);
    } catch {
      resolvedUrl = null;
    }

    const unsupportedScheme =
      !resolvedUrl ||
      (resolvedUrl.protocol !== 'http:' && resolvedUrl.protocol !== 'https:');
    const hasCreds = hasEmbeddedCredentials(rawLink.href) || Boolean(resolvedUrl?.username || resolvedUrl?.password);
    const sameOrigin = Boolean(!unsupportedScheme && resolvedUrl && resolvedUrl.origin === safeOrigin);
    const pathname = resolvedUrl && !unsupportedScheme ? sanitizeScanPath(resolvedUrl.pathname) : '/';
    const displayUrl =
      resolvedUrl && !unsupportedScheme
        ? sanitizeScanDisplayUrl(resolvedUrl.href)
        : '[unsupported-scheme]';

    links.push({
      displayUrl,
      pathname,
      origin: resolvedUrl && !unsupportedScheme ? resolvedUrl.origin : '',
      sameOrigin,
      text: sanitizeEvidenceText(rawLink.text, 80),
      selector: sanitizeSelector(rawLink.selector),
      isDownloadOrAction: rawLink.isDownloadOrAction,
      hasCredentials: hasCreds,
      unsupportedScheme,
    });

    if (
      sameOrigin &&
      !unsupportedScheme &&
      !hasCreds &&
      !rawLink.isDownloadOrAction &&
      resolvedUrl &&
      resolvedUrl.pathname !== raw.pathname
    ) {
      // Transient query-free, credential-free HTTP(S) candidate URL on bound origin
      probeCandidateSet.add(`${safeOrigin}${resolvedUrl.pathname || '/'}`);
    }
  }

  const images: SnapshotImage[] = raw.images.map((img) => {
    let resolvedImgSrc = '';
    if (img.rawSrc) {
      try {
        const u = new URL(img.rawSrc, raw.baseURI || raw.rawDocumentUrl);
        resolvedImgSrc = sanitizeScanDisplayUrl(u.href);
      } catch {
        resolvedImgSrc = sanitizeEvidenceText(img.rawSrc, 80);
      }
    }
    return {
      selector: sanitizeSelector(img.selector),
      alt: sanitizeEvidenceText(img.alt, 80),
      hasSrc: img.hasSrc,
      srcSanitized: resolvedImgSrc,
      visible: img.visible,
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      loadingAttr: img.loadingAttr,
      isLazyPending: img.isLazyPending,
      loadFailed: img.loadFailed,
      role: img.role,
    };
  });

  const formControls: SnapshotFormControl[] = raw.formControls.map((fc) => ({
    ...fc,
    selector: sanitizeSelector(fc.selector),
    accessibleName: sanitizeEvidenceText(fc.accessibleName, 80),
    validationMessageVisible: fc.validationMessageVisible
      ? sanitizeEvidenceText(fc.validationMessageVisible, 100)
      : null,
  }));

  const interactiveControls: SnapshotInteractiveControl[] = raw.interactiveControls.map((ctrl) => {
    let hrefPathname: string | null = null;
    if (ctrl.rawHref) {
      try {
        const u = new URL(ctrl.rawHref, raw.baseURI || raw.rawDocumentUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          hrefPathname = sanitizeScanPath(u.pathname);
        }
      } catch {
        hrefPathname = null;
      }
    }
    return {
      selector: sanitizeSelector(ctrl.selector),
      tagName: ctrl.tagName,
      role: ctrl.role,
      effectiveType: ctrl.effectiveType,
      accessibleName: sanitizeEvidenceText(ctrl.accessibleName, 80),
      ariaLabel: ctrl.ariaLabel ? sanitizeEvidenceText(ctrl.ariaLabel, 80) : null,
      dataAction: ctrl.dataAction ? sanitizeEvidenceText(ctrl.dataAction, 60) : null,
      formId: ctrl.formId ? sanitizeEvidenceText(ctrl.formId, 60) : null,
      formAction: ctrl.formAction ? sanitizeScanPath(ctrl.formAction) : null,
      hrefPathname,
      hasHref: ctrl.hasHref,
      visible: ctrl.visible,
      enabled: ctrl.enabled,
      uniqueSelector: ctrl.uniqueSelector,
      matchCount: ctrl.matchCount,
      isFormSubmitCandidate: ctrl.isFormSubmitCandidate,
    };
  });

  const markers: SnapshotTextMarker[] = raw.markers.map((m) => ({
    selector: sanitizeSelector(m.selector),
    text: sanitizeEvidenceText(m.text, 120),
    visible: m.visible,
  }));

  return {
    schemaVersion: SCAN_SCHEMA_VERSION,
    capturedAt: raw.capturedAt,
    isTopFrame: raw.isTopFrame,
    documentUrl: sanitizeScanDisplayUrl(raw.rawDocumentUrl),
    origin: safeOrigin,
    pathname: sanitizeScanPath(raw.pathname),
    title: sanitizeEvidenceText(raw.title, 100),
    iframeCount: raw.iframeCount,
    shadowRootCount: raw.shadowRootCount,
    links,
    images,
    formControls,
    interactiveControls,
    markers,
    truncated: raw.truncated,
    timedOutInCollector: raw.timedOutInCollector,
    linkProbeCandidates: Array.from(probeCandidateSet).slice(0, 12),
  };
}
