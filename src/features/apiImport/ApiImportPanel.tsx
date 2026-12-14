import { Button, PAGE_TITLE } from '@bhramastra/ui';
import { ArrowLeft, FileUp, X, Zap } from 'lucide-react';
import { useFeature } from '../../store/useFeatureStore';
import { useSessionStore } from '../../store/useSessionStore';
import { openSuiteNext } from '../apiSuite/openSuite';
import type { Depth } from '../../apiImport';
import { field } from '../repository/ui';
import { CasesView } from './CasesView';
import { FilePicker } from './FilePicker';
import { InventoryView } from './InventoryView';
import { useApiImport } from './useApiImport';

/** Import file → inventory → select → generate → review and edit → save. Nothing here sends an API request. */
export function ApiImportPanel({ onClose }: { onClose(): void }) {
  const flow = useApiImport();
  const { stage } = flow;
  const canSuites = useFeature('apiSuites');
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  return (
    <section aria-label="Import API" data-testid="api-import" className="flex flex-col gap-3">
      <header className="flex items-center justify-between gap-2 px-1">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2`}>
          <FileUp size={17} className="text-accent-text" aria-hidden="true" /> Import API
        </h1>
        <div className="flex gap-1.5">
          {(stage.name === 'inventory' || stage.name === 'cases') && (
            <Button size="small" onClick={flow.back}>
              <ArrowLeft size={14} aria-hidden="true" /> Back
            </Button>
          )}
          <Button size="small" onClick={onClose} aria-label="Close import">
            <X size={14} aria-hidden="true" /> Close
          </Button>
        </div>
      </header>

      {flow.error && (
        <p role="alert" data-testid="api-error" className="m-0 rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{flow.error}</p>
      )}

      {stage.name === 'pick' && <FilePicker onFile={(file) => void flow.open(file)} />}

      {stage.name === 'inventory' && (
        <>
          {stage.inventory.operations.length > 0 && (
            <div className="surface flex flex-col gap-2 p-3">
              <label className="flex items-center justify-between gap-2 text-[12.5px] text-text">
                How thorough
                <select className={`${field} !w-48`} value={flow.depth} data-testid="api-depth" onChange={(e) => flow.setDepth(e.target.value as Depth)}>
                  <option value="quick">Quick: valid and missing</option>
                  <option value="normal">Normal: also bad values and sign-in</option>
                  <option value="deep">Deep: also odd input and combinations</option>
                </select>
              </label>
              {canSuites && <>
              <Button variant="primary" block data-testid="api-create-suite" disabled={flow.saving} onClick={() => void flow.createSuite()}>
                <Zap size={15} aria-hidden="true" /> {flow.saving ? 'Creating…' : 'Create automated suite'}
              </Button>
              <p className="m-0 text-[11.5px] text-muted">All {stage.inventory.operations.length} operations, ready to run. Or choose below and review the cases first.</p>
              </>}
            </div>
          )}
        <InventoryView inventory={stage.inventory} selected={flow.operations} onChange={flow.setOperations} onGenerate={flow.generate} />
        </>
      )}
      {stage.name === 'cases' && (
        <CasesView cases={flow.cases} chosen={flow.chosen} saving={flow.saving} onChange={flow.setChosen} onEdit={flow.edit} onSave={() => void flow.save()} />
      )}
      {stage.name === 'saved' && (
        <div className="surface flex flex-col gap-2 p-4 text-[12.5px] text-muted" role="status" data-testid="api-saved">
          <p className="m-0 font-semibold text-text">{stage.plan.add.length} drafts saved</p>
          {stage.plan.unchanged.length > 0 && <p className="m-0">{stage.plan.unchanged.length} skipped: already imported.</p>}
          {stage.plan.changed.length > 0 && (
            <>
              <p className="m-0">{stage.plan.changed.length} skipped: the file has changed since they were imported. Your saved cases were kept:</p>
              <ul className="m-0 pl-4">
                {stage.plan.changed.map((tc) => <li key={tc.id}>{tc.title}</li>)}
              </ul>
              <p className="m-0">To take the new version, delete the saved case and import again.</p>
            </>
          )}
          <Button
            variant="primary"
            block
            data-testid="api-open-suite"
            onClick={() => {
              openSuiteNext(stage.suite.id);
              setActiveTab('repository');
            }}
          >
            <Zap size={15} aria-hidden="true" /> Set up and run the suite ({stage.suite.items.length} cases)
          </Button>
          <Button block onClick={onClose}>Open Review</Button>
        </div>
      )}
    </section>
  );
}
