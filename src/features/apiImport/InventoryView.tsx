import { Badge, Button } from '@bhramastra/ui';
import { requiredValues, type ApiInventory, type ImportIssue } from '../../apiImport';
import { actionBar, listCard } from '../repository/ui';
import { toggled } from './selection';

function Issues({ issues }: { issues: readonly ImportIssue[] }) {
  if (!issues.length) return null;
  return (
    <details className={`${listCard} px-3`} data-testid="api-issues">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[12.5px] font-semibold text-warning">
        {issues.length} skipped or unsupported
      </summary>
      <ul className="m-0 mb-2 flex list-none flex-col gap-1.5 p-0 text-[12px] text-muted [overflow-wrap:anywhere]">
        {issues.map((issue, index) => (
          <li key={index}>
            <strong className="text-text">{issue.kind === 'skipped' ? 'Skipped' : 'Unsupported'}</strong> at <code>{issue.location}</code>: {issue.reason}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Every operation found in the file; the tester chooses which get test cases. */
export function InventoryView({ inventory, selected, onChange, onGenerate }: {
  inventory: ApiInventory;
  selected: ReadonlySet<string>;
  onChange(next: ReadonlySet<string>): void;
  onGenerate(): void;
}) {
  const all = inventory.operations.map((o) => o.key);
  const allChosen = all.length > 0 && selected.size === all.length;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[12.5px] text-muted [overflow-wrap:anywhere]" data-testid="api-summary">
        <strong className="text-text">{inventory.title}</strong> · {inventory.formatLabel} · {all.length} imported,{' '}
        {inventory.issues.filter((i) => i.kind === 'skipped').length} skipped, {inventory.issues.filter((i) => i.kind === 'unsupported').length} unsupported
      </p>
      <Issues issues={inventory.issues} />
      {all.length > 0 && (
        <label className="flex min-h-[44px] items-center gap-2 text-[12.5px] font-semibold text-text">
          <input type="checkbox" checked={allChosen} onChange={() => onChange(new Set(allChosen ? [] : all))} />
          Select all operations
        </label>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {inventory.operations.map((op) => (
          <li key={op.key} className={listCard}>
            <label className="flex min-w-0 cursor-pointer gap-2.5 p-3">
              <input type="checkbox" className="mt-1" checked={selected.has(op.key)} onChange={() => onChange(toggled(selected, op.key))} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge mono size="small">{op.method}</Badge>
                  <code className="text-[12.5px] text-text">{op.path}</code>
                </span>
                <span className="mt-1 block text-[12px] text-muted">
                  {[op.folder.join(' / '), op.name !== `${op.method} ${op.path}` ? op.name : ''].filter(Boolean).join(' · ')}
                </span>
                {op.examples.length > 0 && (
                  <span className="mt-1 block text-[12px] text-muted">
                    Saved examples: {op.examples.map((e) => `${e.name}${e.status ? ` (${e.status})` : ''}`).join(', ')}
                  </span>
                )}
                <span className="mt-1 block text-[11.5px] text-muted">Required values: {requiredValues(op).join(', ')}</span>
                {op.reviewNotes.length > 0 && <span className="mt-1 block text-[11.5px] text-warning">{op.reviewNotes.length} to review</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className={actionBar}>
        <Button variant="primary" block disabled={!selected.size} data-testid="api-generate" onClick={onGenerate}>
          Generate cases for {selected.size} {selected.size === 1 ? 'operation' : 'operations'}
        </Button>
      </div>
    </div>
  );
}
