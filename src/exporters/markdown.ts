import {
  ActionRecord,
  CheckpointRecord,
  MetricRecord,
  NetworkEvidence,
  Recording,
  TestCaseRevision,
} from '../shared/types';
import { sanitizeDiagnosticText } from '../shared/sanitize';

export function exportMarkdown(
  recording: Recording,
  revision: TestCaseRevision,
  actions: ActionRecord[],
  checkpoints: CheckpointRecord[],
  metrics: MetricRecord[],
  network: NetworkEvidence[]
): string {
  const lines: string[] = [];
  lines.push(`# ${sanitizeDiagnosticText(revision.title)}`);
  lines.push('');
  lines.push(`**Recording ID:** \`${recording.recordingId}\``);
  lines.push(`**Allowed Origin:** \`${recording.allowedOrigin}\``);
  lines.push(`**Objective:** ${sanitizeDiagnosticText(revision.objective)}`);
  lines.push(`**Preconditions:** ${sanitizeDiagnosticText(revision.preconditions)}`);
  lines.push('');

  const paramKeys = Object.keys(revision.parameters);
  if (paramKeys.length > 0) {
    lines.push('## Runtime Parameters');
    for (const key of paramKeys) {
      lines.push(`- \`${key}\`: \`${sanitizeDiagnosticText(revision.parameters[key])}\``);
    }
    lines.push('');
  }

  lines.push('## Steps');
  lines.push('| # | Action | Expected | Actual | Outcome | Performance |');
  lines.push('|---|---|---|---|---|---|');

  revision.steps
    .filter((s) => !s.excluded)
    .forEach((step, idx) => {
      const stepCheckpoints = checkpoints.filter((c) =>
        step.checkpointIds.includes(c.checkpointId)
      );
      const expected =
        stepCheckpoints.map((c) => `${c.kind}: ${c.expectedValue}`).join('; ') || '—';
      const actual =
        stepCheckpoints.map((c) => c.observedResult).join('; ') ||
        step.observedOutcomes.join('; ') ||
        '—';
      const outcome =
        stepCheckpoints.map((c) => `${c.evaluationResult} (${c.approvalState})`).join('; ') ||
        'Unverified';

      const stepMetrics = metrics.filter((m) =>
        step.actionIds.includes(m.actionId ?? '')
      );
      const perf =
        stepMetrics
          .map((m) =>
            m.valueMs !== null
              ? `${m.name}: ${m.valueMs}ms`
              : `${m.name}: unavailable (${m.reason ?? 'unknown'})`
          )
          .join('; ') || '—';

      lines.push(
        `| ${idx + 1} | ${sanitizeDiagnosticText(step.description)} | ${sanitizeDiagnosticText(expected)} | ${sanitizeDiagnosticText(actual)} | ${outcome} | ${perf} |`
      );
    });

  lines.push('');
  lines.push('## Performance & Network Summary');
  for (const m of metrics.filter((x) => x.scope === 'document' || x.scope === 'network')) {
    lines.push(
      `- **${m.name}** (${m.status}): ${m.valueMs !== null ? `${m.valueMs}ms` : `unavailable (${m.reason ?? 'n/a'})`}`
    );
  }
  for (const n of network) {
    lines.push(
      `- Network \`${n.method} ${n.sanitizedPath}\` → ${n.status ?? 'pending'} (${n.durationMs ?? 'n/a'}ms, confidence: ${n.confidence})`
    );
  }

  if (recording.gaps.length > 0) {
    lines.push('');
    lines.push('## Coverage Gaps');
    for (const g of recording.gaps) {
      lines.push(`- **${g.reason}**: ${sanitizeDiagnosticText(g.details)}`);
    }
  }

  return lines.join('\n');
}
