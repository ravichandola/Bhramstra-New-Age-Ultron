import { Button, ThemedSelect } from '@bhramastra/ui';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { confirmAndDelete } from '../../shared/confirm';
import { field, iconButton } from './ui';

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
  const [invalid, setInvalid] = useState<string | null>(null);
  const active = suites.find((s) => s.id === activeId);
  const id = (part: string) => `${kind}-suite-${part}`;
  const problem = invalid ?? error;

  const open = (next: 'create' | 'rename') => {
    setText(next === 'rename' ? active?.name ?? '' : '');
    setInvalid(null);
    setMode(next);
  };
  const close = () => {
    setInvalid(null);
    setMode('idle');
  };
  const submit = async () => {
    const name = text.replace(/\s+/g, ' ').trim();
    if (!name) return setInvalid('Give the suite a name.');
    const taken = suites.some((s) => s.name.toLowerCase() === name.toLowerCase() && !(mode === 'rename' && s.id === activeId));
    if (taken) return setInvalid(`A suite called “${name}” already exists.`);
    if (mode === 'create') {
      if (await onCreate(name)) close();
    } else {
      await onRename(name);
      close();
    }
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid={id('picker')}>
      {mode === 'idle' ? (
        <div className="flex items-center gap-1">
          {suites.length > 0 ? (
            <div className="min-w-0 flex-1">
              <ThemedSelect
                id={id('select')}
                testId={id('select')}
                ariaLabel="Suite"
                value={activeId ?? ''}
                disabled={disabled}
                options={suites.map((s) => ({ value: s.id, label: `${s.name} (${s.count})` }))}
                onChange={onSelect}
              />
            </div>
          ) : (
            <p className="m-0 flex-1 text-[12.5px] text-muted">No suites yet.</p>
          )}
          <button type="button" className={iconButton} data-testid={id('new')} aria-label="New suite" title="New suite" disabled={disabled} onClick={() => open('create')}>
            <Plus size={17} aria-hidden="true" />
          </button>
          {active && (
            <>
              <button type="button" className={iconButton} data-testid={id('rename')} aria-label="Rename suite" title="Rename suite" disabled={disabled} onClick={() => open('rename')}>
                <Pencil size={15} aria-hidden="true" />
              </button>
              {canDelete && (
                <button
                  type="button"
                  className={`${iconButton} hover:!bg-danger/10 hover:!text-danger`}
                  data-testid={id('delete')}
                  aria-label="Delete suite"
                  title="Delete suite"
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
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <input
            className={`${field} min-h-[44px]`}
            autoFocus
            aria-label={mode === 'create' ? 'New suite name' : 'Suite name'}
            aria-invalid={Boolean(problem)}
            data-testid={id('name')}
            placeholder={mode === 'create' ? 'New suite name, e.g. Checkout smoke' : 'Suite name'}
            maxLength={60}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setInvalid(null);
            }}
          />
          {problem && <span role="alert" data-testid={id('error')} className="text-[12px] text-danger">{problem}</span>}
          <div className="flex gap-2">
            <Button variant="primary" className="min-h-[44px] flex-1" type="submit" data-testid={id('save')}>{mode === 'create' ? 'Create suite' : 'Save name'}</Button>
            <Button className="min-h-[44px]" data-testid={id('cancel')} onClick={close}>Cancel</Button>
          </div>
        </form>
      )}
      {mode === 'idle' && error && <span role="alert" data-testid={id('error')} className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}
