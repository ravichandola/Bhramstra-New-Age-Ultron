import { Badge, Button, type BadgeTone } from '@bhramastra/ui';
import { useState } from 'react';
import { acceptStatus } from '../../apiRun/suite';
import type { ApiItemResult, ApiRun, ApiSuite, Verdict } from '../../apiRun/types';
import { ReportDownload } from '../export/ReportDownload';
import { IssueAction } from '../issues/IssueAction';
import { listCard } from '../repository/ui';
import { BaselineEditor } from './BaselineEditor';
import { CheckEditor } from './CheckEditor';
import { apiIssue } from './issueReport';
import { countVerdicts, runMarkdown, VERDICT_LABEL } from './report';

const TONE: Record<Verdict, BadgeTone> = { passed: 'success', failed: 'danger', review: 'warning', skipped: 'neutral' };
const ORDER: Verdict[] = ['failed', 'review', 'skipped', 'passed'];

function ResultRow({ result, suite, onSuite }: { result: ApiItemResult; suite: ApiSuite; onSuite(next: ApiSuite): void }) {
  const [open, setOpen] = useState(false);
  const item = suite.items.find((i) => i.id === result.itemId);
  const accepted = !!result.status && item?.expect.status === String(result.status);
  return (
    <li className={`${listCard} p-3`} data-testid="api-result">
      <button type="button" aria-expanded={open} className="flex w-full min-w-0 items-start gap-2 text-left" onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1 text-[13px] text-text [overflow-wrap:anywhere]">
          {result.title}
          <span className="block text-[11.5px] text-muted">{result.note ?? `${result.status} in ${result.ms} ms`}</span>
        </span>
        <Badge size="small" tone={TONE[result.verdict]} className="shrink-0">{VERDICT_LABEL[result.verdict]}</Badge>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2 text-[12px] text-muted [overflow-wrap:anywhere]">
          <code className="text-text">{result.request}</code>
          {result.checks.length > 0 && (
            <ul className="m-0 pl-4">
              {result.checks.map((c, i) => (
                <li key={i} className={c.verdict === 'failed' ? 'text-danger' : c.verdict === 'review' ? 'text-warning' : ''}>
                  {c.verdict === 'passed' ? '✓' : c.verdict === 'failed' ? '✗' : '?'} {c.label}{c.detail ? ` (${c.detail})` : ''}
                </li>
              ))}
            </ul>
          )}
          {result.response && <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap rounded-[var(--radius-btn)] bg-bg p-2 text-[11px]">{result.response}</pre>}
          {result.verdict !== 'passed' && !!result.status && item && (
            <Button size="small" data-testid="api-accept" disabled={accepted} onClick={() => onSuite(acceptStatus(suite, item.id, result.status!))}>
              {accepted ? `${result.status} is now expected. Run again to confirm.` : `Accept ${result.status} as expected`}
            </Button>
          )}
          {result.verdict === 'failed' && <IssueAction source="bug_report" {...apiIssue(suite, result)} />}
          {item?.expect.rules && (
            <BaselineEditor rules={item.expect.rules} onChange={(rules) => onSuite({ ...suite, items: suite.items.map((i) => (i.id === item.id ? { ...i, expect: { ...i.expect, rules } } : i)) })} />
          )}
          {item && <CheckEditor key={JSON.stringify(item.expect)} expect={item.expect} onSave={(expect) => onSuite({ ...suite, items: suite.items.map((i) => (i.id === item.id ? { ...i, expect } : i)) })} />}
        </div>
      )}
    </li>
  );
}

export function RunResults({ run, suite, onSuite }: { run: ApiRun; suite: ApiSuite; onSuite(next: ApiSuite): void }) {
  const counts = countVerdicts(run);
  const [filter, setFilter] = useState<Verdict | null>(null);
  const shown = [...run.results].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).filter((r) => !filter || r.verdict === filter);
  return (
    <div className="flex flex-col gap-2.5" data-testid="api-results" data-run={run.id}>
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Results by outcome">
        {ORDER.map((v) => (
          <button key={v} type="button" aria-pressed={filter === v} data-testid={`api-count-${v}`} className={`${listCard} flex flex-col items-center p-2 ${filter === v ? '!border-accent' : ''}`} onClick={() => setFilter(filter === v ? null : v)}>
            <strong className="text-[16px] text-text">{counts[v]}</strong>
            <span className="text-[10.5px] text-muted">{VERDICT_LABEL[v]}</span>
          </button>
        ))}
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((r) => <ResultRow key={r.itemId} result={r} suite={suite} onSuite={onSuite} />)}
      </ul>
      <details className="text-[12.5px]">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-accent-text">Export this run</summary>
        <ReportDownload
          filenameBase="api-run"
          formats={[
            { extension: 'md', label: 'Markdown (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => runMarkdown(suite.name, run) },
            { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json;charset=utf-8', serialize: () => JSON.stringify(run, null, 2) },
          ]}
        />
      </details>
    </div>
  );
}
