import { Badge, Button } from '@bhramastra/ui';
import { useState } from 'react';
import type { GeneratedCase } from '../../apiImport';
import type { TestCase, TestCaseStep } from '../../testcase/types';
import { actionBar, field, listCard } from '../repository/ui';
import { CaseExport } from './CaseExport';
import { toggled } from './selection';

type Filter = 'all' | 'ready' | 'review';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'review', label: 'Needs review' },
];

type Edit = (id: string, patch: Partial<Pick<TestCase, 'title'>>, step?: Partial<Pick<TestCaseStep, 'action' | 'expected'>>) => void;

const area = `${field} font-mono text-[12px] leading-snug`;

function CaseRow({ item, chosen, onToggle, onEdit }: { item: GeneratedCase; chosen: boolean; onToggle(): void; onEdit: Edit }) {
  const { testCase } = item;
  const step = testCase.steps[0]!;
  const ready = item.needsReview.length === 0;
  return (
    <li className={`${listCard} p-3`} data-testid="api-case">
      <div className="flex items-start gap-2.5">
        <input type="checkbox" className="mt-1" aria-label={`Save ${testCase.title}`} checked={chosen} onChange={onToggle} />
        <span className="min-w-0 flex-1 text-[13px] font-medium text-text [overflow-wrap:anywhere]">{testCase.title}</span>
        <Badge size="small" tone={ready ? 'success' : 'warning'} className="shrink-0">{ready ? 'Ready' : 'Needs review'}</Badge>
      </div>
      <details className="mt-1">
        <summary className="flex min-h-[36px] cursor-pointer items-center text-[12px] text-muted">Review and edit</summary>
        <div className="flex flex-col gap-2 text-[12px] text-muted">
          <label>
            Title
            <input className={field} value={testCase.title} onChange={(e) => onEdit(testCase.id, { title: e.target.value })} />
          </label>
          <label>
            Request
            <textarea rows={3} className={area} value={step.action} onChange={(e) => onEdit(testCase.id, {}, { action: e.target.value })} />
          </label>
          <label>
            Expected result
            <textarea rows={4} className={area} value={step.expected} onChange={(e) => onEdit(testCase.id, {}, { expected: e.target.value })} />
          </label>
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{testCase.objective}</p>
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{testCase.preconditions}</p>
        </div>
      </details>
    </li>
  );
}

export function CasesView({ cases, chosen, saving, onChange, onEdit, onSave }: {
  cases: readonly GeneratedCase[];
  chosen: ReadonlySet<string>;
  saving: boolean;
  onChange(next: ReadonlySet<string>): void;
  onEdit: Edit;
  onSave(): void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const ready = cases.filter((c) => c.needsReview.length === 0).length;
  const shown = cases.filter((c) => filter === 'all' || (c.needsReview.length === 0) === (filter === 'ready'));
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[12.5px] text-muted" data-testid="api-case-summary">
        {cases.length} cases: {ready} ready, {cases.length - ready} need review. No request has been sent.
      </p>
      <div className="flex gap-1.5" role="group" aria-label="Show cases">
        {FILTERS.map((f) => (
          <Button key={f.id} size="small" variant={filter === f.id ? 'primary' : 'ghost'} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}
          </Button>
        ))}
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((item) => (
          <CaseRow key={item.testCase.id} item={item} chosen={chosen.has(item.testCase.id)} onToggle={() => onChange(toggled(chosen, item.testCase.id))} onEdit={onEdit} />
        ))}
      </ul>
      <CaseExport cases={cases.filter((c) => chosen.has(c.testCase.id)).map((c) => c.testCase)} />
      <div className={actionBar}>
        <Button variant="primary" block disabled={!chosen.size || saving} data-testid="api-save" onClick={onSave}>
          {saving ? 'Saving…' : `Save ${chosen.size} ${chosen.size === 1 ? 'draft' : 'drafts'} to Review`}
        </Button>
      </div>
    </div>
  );
}
