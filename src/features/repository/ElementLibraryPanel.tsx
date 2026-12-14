import { Badge, Button, EmptyState, Select } from '@bhramastra/ui';
import { Boxes, ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { byOrigin, isFragileElement, readableLocator, usage } from '../../elements/library';
import { describeCandidate } from '../../elements/key';
import type { SharedElement } from '../../elements/types';
import { confirmAction } from '../../shared/confirm';
import { useElementStore } from '../../store/useElementStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { field, iconButton, listCard } from './ui';

const plural = (n: number) => `${n} test ${n === 1 ? 'case' : 'cases'}`;

/**
 * The shared element library: every element authorized test cases act on, per app. Fixing one here (another
 * locator, a better name) fixes every test case that uses it, so a change says how many it touches first.
 */
export function ElementLibraryPanel() {
  const elements = useElementStore((s) => s.elements);
  const error = useElementStore((s) => s.error);
  const testCases = useTestCaseStore((s) => s.testCases);
  useEffect(() => {
    void useElementStore.getState().load();
  }, []);

  const used = useMemo(() => usage(elements, testCases), [elements, testCases]);
  const titles = useMemo(() => new Map(testCases.map((t) => [t.id, t.title])), [testCases]);
  const groups = useMemo(() => byOrigin(elements), [elements]);

  if (!elements.length) {
    return (
      <EmptyState
        testId="elements-empty"
        icon={Boxes}
        title="No shared elements yet"
        hint="When a recorded test case is authorized, the buttons and fields it uses appear here, shared by every test that uses them."
      />
    );
  }

  return (
    <section aria-label="Shared elements" data-testid="elements-section" className="flex flex-col gap-3">
      <p className="m-0 px-1 text-[12px] text-muted">Change an element once and every test case that uses it follows.</p>
      {error && <p role="alert" className="m-0 px-1 text-[12px] text-danger" data-testid="elements-error">{error}</p>}
      {groups.map(([origin, list]) => (
        <section key={origin} aria-label={`Elements of ${origin || 'this app'}`} className={listCard} data-testid={`elements-app-${origin}`}>
          <h3 className="m-0 border-b border-line px-3 py-2 text-[12.5px] font-semibold text-text">
            {origin || 'This app'} <span className="font-normal text-muted">({list.length})</span>
          </h3>
          <ul className="m-0 list-none divide-y divide-line p-0">
            {list.map((e) => (
              <ElementRow key={e.id} element={e} usedBy={(used[e.id] ?? []).map((id) => titles.get(id) ?? id)} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function ElementRow({ element, usedBy }: { element: SharedElement; usedBy: string[] }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(element.name);
  const [open, setOpen] = useState(false);
  const fragile = isFragileElement(element);
  const tid = (part: string) => `element-${part}-${element.id}`;

  const saveName = async () => {
    if (await useElementStore.getState().rename(element.id, name)) setRenaming(false);
  };
  const choose = async (candidateId: string) => {
    if (candidateId === element.locator.selectedId) return;
    const option = element.locator.candidates.find((c) => c.id === candidateId);
    const ok = await confirmAction({
      title: `Change how “${element.name}” is found?`,
      description: `This changes ${plural(usedBy.length)}. They find the element by ${option ? describeCandidate(option) : 'the new locator'} from their next run.`,
      details: usedBy.slice(0, 10),
      confirmLabel: 'Change locator',
      tone: 'warning',
    });
    if (ok) await useElementStore.getState().chooseCandidate(element.id, candidateId);
  };

  return (
    <li className="flex flex-col gap-2 px-3 py-2.5" data-testid={tid('row')}>
      <div className="flex min-h-[44px] items-center justify-between gap-2">
        {renaming ? (
          <form
            className="flex flex-1 items-center gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              void saveName();
            }}
          >
            <input
              className={field}
              aria-label="Element name"
              data-testid={tid('name-input')}
              value={name}
              maxLength={80}
              autoFocus
              onChange={(ev) => setName(ev.target.value)}
            />
            <Button type="submit" variant="primary" data-testid={tid('name-save')}>Save</Button>
            <Button onClick={() => { setName(element.name); setRenaming(false); }}>Cancel</Button>
          </form>
        ) : (
          <>
            <h4 className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold text-text" data-testid={tid('name')}>{element.name}</h4>
            {fragile && (
              <Badge tone="warning" title="This locator may break when the page layout changes. Choose another one below." data-testid={tid('fragile')}>
                Fragile
              </Badge>
            )}
            <button
              type="button"
              aria-label={`Rename ${element.name}`}
              data-testid={tid('rename')}
              className={iconButton}
              onClick={() => setRenaming(true)}
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      <p className="m-0 break-all font-mono text-[11.5px] text-muted" data-testid={tid('locator')}>{readableLocator(element)}</p>

      {element.locator.candidates.length > 1 && (
        <Select
          aria-label={`Locator for ${element.name}`}
          data-testid={tid('candidate')}
          value={element.locator.selectedId}
          onChange={(ev) => void choose(ev.target.value)}
        >
          {element.locator.candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {describeCandidate(c)}{c.fragile ? ' (fragile)' : ''}{c.matchCount !== 1 ? ` (matched ${c.matchCount})` : ''}
            </option>
          ))}
        </Select>
      )}

      <button
        type="button"
        aria-expanded={open}
        disabled={!usedBy.length}
        data-testid={tid('usage')}
        className="flex min-h-[44px] items-center gap-1 self-start rounded-[var(--radius-btn)] px-1 text-[12px] font-semibold text-accent-text hover:bg-card disabled:text-muted"
        onClick={() => setOpen((v) => !v)}
      >
        {usedBy.length > 0 && (open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />)}
        Used in {plural(usedBy.length)}
      </button>
      {open && (
        <ul className="m-0 list-disc pl-6 text-[12px] text-text" data-testid={tid('usage-list')}>
          {usedBy.map((title, i) => <li key={`${title}-${i}`}>{title}</li>)}
        </ul>
      )}
    </li>
  );
}
