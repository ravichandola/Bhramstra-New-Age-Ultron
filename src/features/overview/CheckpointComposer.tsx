import { Button, Note, ThemedSelect } from '@bhramastra/ui';
import { Crosshair, Table2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { preferContentIndependent } from '../../locators/checkLocator';
import { useSessionStore } from '../../store/useSessionStore';
import { CHECKPOINT_KIND_LABELS, ELEMENT_CHECKPOINT_KINDS, kindNeedsValue } from '../../shared/checkpointKinds';
import { describeTableCheck } from '../../tables/describe';
import { specFromPicked } from '../../tables/fromPicked';
import { problems as tableProblems } from '../../tables/form';
import type { TableSpec } from '../../tables/types';
import type { CheckpointKind, PickedElement, PickedTable } from '../../types/session';
import { describePdfCheck } from '../../pdf/describe';
import { blankPdfSpec } from '../../pdf/form';
import type { PdfSpec } from '../../pdf/types';
import { validatePdfSpec } from '../../pdf/validate';
import { PdfCheckForm } from './PdfCheckForm';
import { TableCheckForm } from './TableCheckForm';

interface CheckpointComposerProps {
  onSubmitted: () => void;
}

export function CheckpointComposer({ onSubmitted }: CheckpointComposerProps) {
  const [kind, setKind] = useState<CheckpointKind>('visible');
  const [selector, setSelector] = useState('');
  const [picked, setPicked] = useState<PickedElement | null>(null);
  const [expectedValue, setExpectedValue] = useState('');
  const [requireExists, setRequireExists] = useState(true);

  const [mode, setMode] = useState<'element' | 'table' | 'pdf'>('element');
  const [pdfSpec, setPdfSpec] = useState<PdfSpec>(blankPdfSpec);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  /** A PDF that is downloaded has to be chosen: the extension never downloads it a second time. */
  const pdfReady = validatePdfSpec(pdfSpec).length === 0 && (pdfSpec.from === 'opened' || pdfFile !== null);
  const [pickedTable, setPickedTable] = useState<PickedTable | null>(null);
  const [tableSpec, setTableSpec] = useState<TableSpec | null>(null);
  const [tableError, setTableError] = useState('');
  const [picking, setPicking] = useState(false);

  const pickElement = useSessionStore((state) => state.pickElement);
  const pickTable = useSessionStore((state) => state.pickTable);
  const addCheckpoint = useSessionStore((state) => state.addCheckpoint);

  const handlePickElement = async () => {
    const el = await pickElement();
    setPicked(el);
    setSelector(el.selector);
    if (!expectedValue && kindNeedsValue(kind)) {
      setExpectedValue(
        kind === 'url_matches' ? el.currentUrl : el.sampleText
      );
    }
  };

  const handlePickTable = async (manual: boolean) => {
    setPicking(true);
    setTableError('');
    try {
      const table = await pickTable(manual ? { manual: true } : undefined);
      setPickedTable(table);
      setTableSpec(specFromPicked(table));
    } catch (error) {
      setPickedTable(null);
      setTableSpec(null);
      setTableError(error instanceof Error && error.message ? error.message : 'No table picked');
    } finally {
      setPicking(false);
    }
  };

  const switchMode = (next: 'element' | 'table' | 'pdf') => {
    setMode(next);
    setTableError('');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'pdf') {
      if (!pdfReady) return;
      await addCheckpoint({ kind: 'pdf', selector: 'body', expectedValue: describePdfCheck(pdfSpec), pdf: pdfSpec, ...(pdfFile ? { pdfFile } : {}) });
      setPdfSpec(blankPdfSpec());
      setPdfFile(null);
      onSubmitted();
      return;
    }
    if (mode === 'table') {
      if (!pickedTable || !tableSpec || tableProblems(tableSpec).length > 0) return;
      await addCheckpoint({
        kind: 'table',
        selector: pickedTable.selector,
        expectedValue: describeTableCheck(tableSpec),
        table: tableSpec,
        locator: pickedTable.locator,
        sourceTabId: pickedTable.sourceTabId,
        sourceFrameId: pickedTable.sourceFrameId,
      });
      setPickedTable(null);
      setTableSpec(null);
      onSubmitted();
      return;
    }
    // Keep the stable locator and frame the tester actually picked.
    const fromPick = picked?.selector === selector ? picked : null;
    // A text check must not find its element by that text, or a wrong value could only read as "not found".
    const locator = fromPick?.locator && (kind === 'text_equals' || kind === 'text_contains')
      ? preferContentIndependent(fromPick.locator, fromPick.sampleText)
      : fromPick?.locator;
    await addCheckpoint({
      kind,
      selector: locator && locator !== fromPick?.locator ? locator.selector : selector,
      expectedValue: kindNeedsValue(kind) ? expectedValue : '',
      ...(kind === 'hidden' ? { requireExists } : {}),
      locator,
      sourceTabId: fromPick?.sourceTabId,
      sourceFrameId: fromPick?.sourceFrameId,
    });
    setExpectedValue('');
    setRequireExists(true);
    setSelector('');
    setPicked(null);
    onSubmitted();
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="theme-surface flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-card p-4"
      data-testid="checkpoint-form"
    >
      <div role="group" aria-label="What to check" className="flex gap-2">
        <Button type="button" size="compact" variant={mode === 'element' ? 'primary' : 'ghost'} aria-pressed={mode === 'element'} data-testid="cp-mode-element" onClick={() => switchMode('element')}>
          Element
        </Button>
        <Button type="button" size="compact" variant={mode === 'table' ? 'primary' : 'ghost'} aria-pressed={mode === 'table'} data-testid="cp-mode-table" onClick={() => switchMode('table')}>
          Table
        </Button>
        <Button type="button" size="compact" variant={mode === 'pdf' ? 'primary' : 'ghost'} aria-pressed={mode === 'pdf'} data-testid="cp-mode-pdf" onClick={() => switchMode('pdf')}>
          PDF
        </Button>
      </div>

      {mode === 'element' && (
        <>
      <div className="flex flex-col gap-1">
        <span id="cp-kind-label" className="text-[12px] font-medium text-muted">
          Checkpoint type
        </span>
        <ThemedSelect
          id="cp-kind-select"
          testId="cp-kind-select"
          labelledBy="cp-kind-label"
          value={kind}
          options={ELEMENT_CHECKPOINT_KINDS.filter((k) => k !== 'count').map((k) => ({ value: k, label: CHECKPOINT_KIND_LABELS[k] }))}
          onChange={(value) => setKind(value as CheckpointKind)}
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="pick-element-btn"
          onClick={() => void handlePickElement()}
          className="theme-surface inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12.5px] font-medium text-text hover:border-accent"
        >
          <Crosshair size={14} aria-hidden="true" />
          <span>Pick element</span>
        </button>
        <span className="truncate font-mono text-[11.5px] text-muted">
          {selector || 'No element picked'}
        </span>
      </div>

      {kindNeedsValue(kind) && (
      <div className="flex flex-col gap-1">
        <label htmlFor="cp-expected-input" className="text-[12px] font-medium text-muted">
          Expected value
        </label>
        <input
          id="cp-expected-input"
          data-testid="cp-expected-input"
          type="text"
          value={expectedValue}
          onChange={(e) => setExpectedValue(e.target.value)}
          placeholder="e.g. Monthly Orders Summary or /orders"
          className="min-h-[44px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] text-text placeholder:text-muted"
        />
      </div>
      )}

      {kind === 'hidden' && (
        <label className="flex items-start gap-2 text-[12px] text-muted">
          <input
            type="checkbox"
            data-testid="cp-require-exists"
            checked={requireExists}
            onChange={(e) => setRequireExists(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Element must exist in the page (recommended). Untick only if it is removed from the page when hidden;
            then a wrong locator would also pass.
          </span>
        </label>
      )}
        </>
      )}

      {mode === 'table' && (
        <div className="flex flex-col gap-3" data-testid="cp-table-mode">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" data-testid="pick-table-btn" disabled={picking} onClick={() => void handlePickTable(false)}>
              <Table2 size={14} aria-hidden="true" />
              Pick table
            </Button>
            <Button type="button" variant="ghost" data-testid="pick-table-manual-btn" disabled={picking} onClick={() => void handlePickTable(true)}>
              Pick header and a row
            </Button>
          </div>
          <span className="truncate font-mono text-[11.5px] text-muted" data-testid="cp-table-selector">
            {pickedTable?.selector || 'No table picked'}
          </span>
          {tableError && <Note tone="error" icon live="assertive" data-testid="cp-table-error">{tableError}</Note>}
          {pickedTable?.warnings.map((w) => <Note key={w} icon>{w}</Note>)}
          {tableSpec && <TableCheckForm spec={tableSpec} onChange={setTableSpec} id="cp-table" />}
        </div>
      )}

      {mode === 'pdf' && (
        <div className="flex flex-col gap-3" data-testid="cp-pdf-mode">
          <PdfCheckForm spec={pdfSpec} onChange={setPdfSpec} id="cp-pdf" />
          <div className="flex flex-col gap-1">
            <label htmlFor="cp-pdf-file" className="text-[12px] font-medium text-muted">
              {pdfSpec.from === 'download' ? 'Choose the downloaded file' : 'Or choose the PDF file'}
            </label>
            <input
              id="cp-pdf-file"
              data-testid="cp-pdf-file"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              className="text-[12.5px] text-text"
            />
            <span className="text-[11.5px] text-muted">
              {pdfSpec.from === 'download'
                ? 'The file is read on this computer and not downloaded again. Only what you check for is saved.'
                : 'Without a file, the PDF open in the recorded tab is read.'}
            </span>
          </div>
        </div>
      )}

      <button
        type="submit"
        data-testid="submit-checkpoint-btn"
        disabled={(mode === 'table' && (!tableSpec || tableProblems(tableSpec).length > 0)) || (mode === 'pdf' && !pdfReady)}
        className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
      >
        Add checkpoint
      </button>
    </form>
  );
}
