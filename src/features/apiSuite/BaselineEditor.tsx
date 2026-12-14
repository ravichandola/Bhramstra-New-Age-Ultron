import { useState } from 'react';
import type { FieldMode, FieldRule } from '../../apiRun/types';
import { field } from '../repository/ui';

const MODES: { id: FieldMode; label: string }[] = [
  { id: 'type', label: 'Type only' },
  { id: 'exact', label: 'Exact value' },
  { id: 'echo', label: 'What was sent' },
  { id: 'oneOf', label: 'One of the list' },
  { id: 'format', label: 'Format' },
  { id: 'exists', label: 'Present' },
  { id: 'ignore', label: 'Ignore' },
];
const SHOWN = 30;

/** What each response field is expected to be. Only those worth a look are shown until asked. */
export function BaselineEditor({ rules, onChange }: { rules: readonly FieldRule[]; onChange(next: FieldRule[] | undefined): void }) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const worth = rules.filter((r) => r.maybeStatic !== undefined);
  const list = (query ? rules.filter((r) => r.path.toLowerCase().includes(query.toLowerCase())) : all ? rules : worth).slice(0, 200);
  const count = (mode: FieldMode) => rules.filter((r) => r.mode === mode).length;
  const setMode = (rule: FieldRule, mode: FieldMode) =>
    onChange(
      rules.map((r) => {
        if (r.path !== rule.path) return r;
        const value = r.values ?? (r.maybeStatic !== undefined ? [r.maybeStatic] : undefined);
        // Exact and one-of need a value to compare with.
        return (mode === 'exact' || mode === 'oneOf') && !value ? r : { ...r, mode, ...(value ? { values: value } : {}) };
      }),
    );
  return (
    <div className="flex flex-col gap-2 text-[12px] text-muted" data-testid="api-baseline">
      <p className="m-0">
        <strong className="text-text">Baseline, {rules.length} fields:</strong> {MODES.filter((m) => count(m.id)).map((m) => `${count(m.id)} ${m.label.toLowerCase()}`).join(', ')}.
        {worth.length > 0 && ` ${worth.length} did not change while learning: make them exact if they never should.`}
      </p>
      <input className={field} placeholder="Find a field" aria-label="Find a field" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="m-0 flex max-h-56 list-none flex-col gap-1.5 overflow-y-auto p-0">
        {list.slice(0, all || query ? 200 : SHOWN).map((rule) => (
          <li key={rule.path} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]" title={rule.reason}>
              <code className="text-text">{rule.path}</code>
              {rule.maybeStatic !== undefined && <span className="block">stayed {JSON.stringify(rule.maybeStatic)?.slice(0, 40)}</span>}
            </span>
            <select className={`${field} !w-32 !py-1 !text-[12px]`} aria-label={`Check for ${rule.path}`} value={rule.mode} onChange={(e) => setMode(rule, e.target.value as FieldMode)}>
              {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        <button type="button" className="text-accent-text underline" onClick={() => setAll(!all)}>{all ? 'Show only fields to check' : `Show all ${rules.length}`}</button>
        <button type="button" className="underline" onClick={() => onChange(undefined)}>Learn again on the next run</button>
      </div>
    </div>
  );
}
