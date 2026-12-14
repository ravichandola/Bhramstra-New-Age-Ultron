import { Card } from '@bhramastra/ui';
import { H3 } from '../../shared/layout';
import type { ValidationIssue, ValidationSummary } from '../../shared-kernel/testCases';

/** What blocks review, what blocks automation, and page warnings. Each one leads to where it is fixed. */
export function ValidationPanel({ validation, onFocusIssue: focusIssue }: { validation: ValidationSummary; onFocusIssue: (issue: ValidationIssue) => void }) {
  return (
    <Card as="section" data-testid="validation-panel" className="flex flex-col gap-2">
      <h3 className={H3}>Checks before review &amp; automation</h3>
      {validation.blockers.length > 0 && (
        <div data-testid="validation-blockers" className="flex flex-col gap-1">
          <strong className="text-[12.5px] text-danger">Review blockers ({validation.blockers.length})</strong>
          {validation.blockers.map((issue) => (
            <button
              key={issue.id}
              type="button"
              onClick={() => focusIssue(issue)}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] text-danger underline hover:text-text"
            >
              {issue.message}
            </button>
          ))}
        </div>
      )}
      {validation.readiness.length > 0 && (
        <div data-testid="validation-readiness" className="flex flex-col gap-1">
          <strong className="text-[12.5px] text-muted">Automation readiness ({validation.readiness.length} — manual-only cases can still be reviewed)</strong>
          {validation.readiness.map((issue) => (
            <button
              key={issue.id}
              type="button"
              onClick={() => focusIssue(issue)}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] text-muted underline hover:text-text"
            >
              {issue.message}
            </button>
          ))}
        </div>
      )}
      {validation.warnings.length > 0 && (
        <div data-testid="validation-warnings" className="flex flex-col gap-1">
          <strong className="text-[12.5px] text-accent-text">Page context warnings ({validation.warnings.length})</strong>
          {validation.warnings.map((issue) => (
            <button
              key={issue.id}
              type="button"
              onClick={() => focusIssue(issue)}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] text-accent-text underline hover:text-text"
            >
              {issue.message}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}
