import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { confirmAndDelete } from '../../shared/confirm';
import { field, smallBtn } from './ui';

export interface SuiteOption {
  id: string;
  name: string;
  count: number;
}

interface Props {
  /** Used in test ids and labels: "manual" or "automation". */
  kind: 'manual' | 'automation';
  suites: SuiteOption[];
  activeId: string | null;
  disabled?: boolean;
  error?: string | null;
  canDelete: boolean;
  onSelect: (id: string) => void;
  onCreate: (name: string) => Promise<unknown>;
  onRename: (name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

/** Choose, create, rename and delete suites. Deleting asks first and never touches the test cases themselves. */
export function SuitePicker({ kind, suites, activeId, disabled, error, canDelete, onSelect, onCreate, onRename, onDelete }: Props) {
  const [mode, setMode] = useState<'idle' | 'create' | 'rename'>('idle');
  const [text, setText] = useState('');
  const active = suites.find((s) => s.id === activeId);
  const id = (part: string) => `${kind}-suite-${part}`;

  const open = (next: 'create' | 'rename') => {
    setText(next === 'rename' ? active?.name ?? '' : '');
    setMode(next);
  };
  const submit = async () => {
    if (mode === 'create') {
      if (await onCreate(text)) setMode('idle');
    } else if (mode === 'rename') {
      await onRename(text);
      setMode('idle');
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid={id('picker')}>
      {mode === 'idle' ? (
        <div className="flex items-center gap-2">
          {suites.length > 0 ? (
            <select
              aria-label="Suite"
              data-testid={id('select')}
              className={`${field} flex-1`}
              value={activeId ?? ''}
              disabled={disabled}
              onChange={(e) => onSelect(e.target.value)}
            >
              {suites.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.count})</option>
              ))}
            </select>
          ) : (
            <p className="m-0 flex-1 text-[12.5px] text-muted">No suites yet.</p>
          )}
          <button type="button" className={smallBtn} data-testid={id('new')} disabled={disabled} onClick={() => open('create')}>
            <Plus size={14} aria-hidden="true" /> New
          </button>
          {active && (
            <>
              <button type="button" className={smallBtn} data-testid={id('rename')} aria-label="Rename suite" disabled={disabled} onClick={() => open('rename')}>
                <Pencil size={13} aria-hidden="true" />
              </button>
              {canDelete && (
                <button
                  type="button"
                  className={`${smallBtn} hover:!border-danger hover:text-danger`}
                  data-testid={id('delete')}
                  aria-label="Delete suite"
                  disabled={disabled}
                  onClick={() =>
                    void confirmAndDelete(
                      {
                        title: 'Delete this suite?',
                        description: 'The suite and its saved runs are removed. The test cases in it are not touched.',
                        details: [active.name],
                        confirmLabel: 'Delete suite',
                      },
                      () => onDelete(active.id),
                      'Suite deleted'
                    )
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            className={`${field} flex-1`}
            autoFocus
            aria-label={mode === 'create' ? 'New suite name' : 'Suite name'}
            data-testid={id('name')}
            placeholder="Suite name"
            maxLength={60}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className={smallBtn} data-testid={id('save')}>{mode === 'create' ? 'Create' : 'Save'}</button>
          <button type="button" className={smallBtn} data-testid={id('cancel')} onClick={() => setMode('idle')}>Cancel</button>
        </form>
      )}
      {error && <span role="alert" data-testid={id('error')} className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}
