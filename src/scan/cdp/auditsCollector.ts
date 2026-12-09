import { trySend, type CdpTransport } from './transport';

/** Subset of CDP `Audits.InspectorIssue` we read. Everything else is ignored. */
export interface RawAuditIssue {
  code?: string;
  details?: {
    mixedContentIssueDetails?: {
      resourceType?: string;
      resolutionStatus?: string;
      insecureURL?: string;
    };
    contentSecurityPolicyIssueDetails?: {
      violatedDirective?: string;
      isReportOnly?: boolean;
      blockedURL?: string;
    };
    cookieIssueDetails?: {
      cookieWarningReasons?: string[];
      cookieExclusionReasons?: string[];
    };
    deprecationIssueDetails?: { type?: string };
    corsIssueDetails?: { corsErrorStatus?: { corsError?: string }; isWarning?: boolean };
    genericIssueDetails?: { errorType?: string };
  };
}

export interface AuditsCollector {
  /** False when `Audits.enable` was rejected by the runtime. */
  readonly supported: boolean;
  collect: () => RawAuditIssue[];
  /**
   * Forgets issues seen so far. Chrome keeps issues per document and replays the current one on
   * every `Audits.enable`, so reusing one tab for several pages resets here instead of re-enabling.
   */
  reset: () => void;
  /** Stops listening; call when the transport outlives the collector. */
  stop: () => void;
}

const MAX_ISSUES = 200;

/**
 * Subscribes to browser-reported issues. Chrome replays issues raised before
 * `Audits.enable`, so attaching before navigation is enough.
 */
export async function startAuditsCollector(transport: CdpTransport): Promise<AuditsCollector> {
  const issues: RawAuditIssue[] = [];
  const onIssue = (params: unknown) => {
    const issue = (params as { issue?: RawAuditIssue } | null)?.issue;
    if (issue && issues.length < MAX_ISSUES) issues.push(issue);
  };
  transport.on('Audits.issueAdded', onIssue);
  const supported = await trySend(transport, 'Audits.enable');
  return {
    supported,
    collect: () => [...issues],
    reset: () => {
      issues.length = 0;
    },
    stop: () => transport.off('Audits.issueAdded', onIssue),
  };
}
