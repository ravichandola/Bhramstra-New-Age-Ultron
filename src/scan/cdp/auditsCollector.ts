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
  };
}

export interface AuditsCollector {
  /** False when `Audits.enable` was rejected by the runtime. */
  readonly supported: boolean;
  collect: () => RawAuditIssue[];
}

const MAX_ISSUES = 200;

/**
 * Subscribes to browser-reported issues. Chrome replays issues raised before
 * `Audits.enable`, so attaching before navigation is enough.
 */
export async function startAuditsCollector(transport: CdpTransport): Promise<AuditsCollector> {
  const issues: RawAuditIssue[] = [];
  transport.on('Audits.issueAdded', (params) => {
    const issue = (params as { issue?: RawAuditIssue } | null)?.issue;
    if (issue && issues.length < MAX_ISSUES) issues.push(issue);
  });
  const supported = await trySend(transport, 'Audits.enable');
  return { supported, collect: () => [...issues] };
}
