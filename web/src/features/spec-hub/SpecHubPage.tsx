import { Badge, Button, Card, EmptyState, Note } from '@bhramastra/ui';
import { FileCode2, FilePlus2, FileUp, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import {
  parseSpecWithHash,
  STARTER_LOGIN_SPEC_YAML,
  type SpecDocument,
  type SpecSummary,
} from '../../domain/specHub';
import { isAdmin } from '../../domain/workspace';
import { useFeedback } from '../../shared/feedback';
import { CARD, CARDS, LinkButton, LoadError, Loading, PageHead, Tabs } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { SpecCompareImpactTab } from './SpecCompareImpactTab';
import { SpecEditorTab } from './SpecEditorTab';
import { SpecGenerateTestsTab } from './SpecGenerateTestsTab';
import { SpecImportModal, type SpecImportSubmission } from './SpecImportModal';
import { SpecOverviewTab } from './SpecOverviewTab';

type Tab = 'overview' | 'editor' | 'compare' | 'tests';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview & Validation' },
  { id: 'editor', label: 'Editor' },
  { id: 'compare', label: 'Compare & Impact' },
  { id: 'tests', label: 'Generate Tests' },
];

/**
 * 1.1 Spec Hub — Design & Build API blueprints:
 * Import, edit (structured + YAML/JSON), validate, compare versions,
 * detect breaking changes, inspect impacted test cases, and generate test drafts.
 */
export function SpecHubPage({ workspace, workbench, me, go }: ScreenProps) {
  const { specHub } = useServices();
  const { toast, confirm } = useFeedback();
  const enabled = workbench?.access.state === 'ready' && workbench.access.enabled;

  const listState = useLoad<SpecSummary[]>(
    () => (specHub && enabled ? specHub.list(workspace.id) : Promise.resolve([])),
    [workspace.id, enabled, specHub],
  );

  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<SpecDocument | null>(null);
  const [selectedRevNum, setSelectedRevNum] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [importMode, setImportMode] = useState<'create' | 'revision' | null>(null);
  const [creatingStarter, setCreatingStarter] = useState(false);

  const specs = listState.data ?? [];

  // Select the first spec automatically once loaded.
  useEffect(() => {
    if (!activeId && specs.length > 0) {
      setActiveId(specs[0]!.id);
    } else if (activeId && listState.data && !listState.data.some((s) => s.id === activeId)) {
      setActiveId(listState.data[0]?.id ?? null);
      setActiveDoc(null);
    }
  }, [activeId, specs, listState.data]);

  useEffect(() => {
    if (!specHub || !activeId || !enabled) {
      setActiveDoc(null);
      return;
    }
    let stale = false;
    specHub.get(workspace.id, activeId).then((doc) => {
      if (stale) return;
      setActiveDoc(doc);
      setSelectedRevNum(doc ? doc.revisions[doc.revisions.length - 1]!.revision : null);
    }).catch((err) => {
      if (!stale) toast(message(err), 'error');
    });
    return () => {
      stale = true;
    };
  }, [specHub, workspace.id, activeId, enabled, toast]);

  if (!specHub || !enabled) {
    return (
      <>
        <PageHead
          title="Spec Hub"
          lead="Design, edit, validate, and version OpenAPI blueprints before coding — with breaking change and impact detection."
        />
        {!workbench || workbench.access.state === 'loading' ? (
          <Loading>Checking workspace access…</Loading>
        ) : workbench.access.state === 'error' ? (
          <LoadError what="API Workbench access" error={workbench.access.error} onRetry={workbench.reload} />
        ) : (
          <Note>
            API Workbench is off for this workspace.{' '}
            {isAdmin(workspace.role) ? <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton> : 'Ask a workspace admin to enable it.'}
          </Note>
        )}
      </>
    );
  }

  const handleCreateStarter = async () => {
    if (creatingStarter) return;
    setCreatingStarter(true);
    try {
      const parsed = await parseSpecWithHash(STARTER_LOGIN_SPEC_YAML);
      if (!parsed.ok) throw new Error(parsed.error);
      const doc = await specHub.create(workspace.id, {
        title: parsed.snapshot.title,
        source: STARTER_LOGIN_SPEC_YAML,
        format: parsed.format,
        note: 'Starter /api/login blueprint',
        snapshot: parsed.snapshot,
        validation: parsed.validation,
        contentHash: parsed.contentHash,
        createdByName: me.name || me.email,
      });
      await listState.reload();
      setActiveId(doc.id);
      setActiveDoc(doc);
      setSelectedRevNum(1);
      setTab('overview');
      toast('Created starter Auth Service API blueprint.');
    } catch (err) {
      toast(message(err), 'error');
    } finally {
      setCreatingStarter(false);
    }
  };

  const handleImportSubmit = async (submission: SpecImportSubmission) => {
    if (importMode === 'revision' && activeDoc) {
      const updated = await specHub.saveRevision(workspace.id, activeDoc.id, {
        source: submission.source,
        format: submission.format,
        note: submission.note,
        snapshot: submission.snapshot,
        validation: submission.validation,
        contentHash: submission.contentHash,
        createdByName: me.name || me.email,
      });
      await listState.reload();
      setActiveDoc(updated);
      setSelectedRevNum(updated.revisions[updated.revisions.length - 1]!.revision);
      setTab('compare');
      toast(`Saved revision ${updated.revisions[updated.revisions.length - 1]!.revision} for "${updated.title}".`);
      return;
    }

    const created = await specHub.create(workspace.id, {
      ...submission,
      createdByName: me.name || me.email,
    });
    await listState.reload();
    setActiveId(created.id);
    setActiveDoc(created);
    setSelectedRevNum(1);
    setTab('overview');
    toast(`Imported "${created.title}".`);
  };

  const handleSaveEditorRevision = async (input: {
    source: string;
    format: 'yaml' | 'json';
    note: string;
    snapshot: SpecDocument['revisions'][number]['snapshot'];
    validation: SpecDocument['revisions'][number]['validation'];
    contentHash: string;
  }) => {
    if (!activeDoc) return;
    try {
      const updated = await specHub.saveRevision(workspace.id, activeDoc.id, {
        ...input,
        createdByName: me.name || me.email,
      });
      await listState.reload();
      setActiveDoc(updated);
      const latest = updated.revisions[updated.revisions.length - 1]!;
      setSelectedRevNum(latest.revision);
      toast(`Saved revision ${latest.revision} (v${latest.version}).`);
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const handleDelete = async (spec: SpecSummary) => {
    const yes = await confirm({
      title: `Delete "${spec.title}"?`,
      text: 'All revisions stored in this browser for this specification will be removed.',
      confirm: 'Delete specification',
      kind: 'danger',
    });
    if (!yes) return;
    try {
      await specHub.remove(workspace.id, spec.id);
      await listState.reload();
      toast(`Deleted "${spec.title}".`);
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const activeRevision = activeDoc
    ? (activeDoc.revisions.find((r) => r.revision === selectedRevNum) ?? activeDoc.revisions[activeDoc.revisions.length - 1]!)
    : null;

  return (
    <>
      <PageHead
        title="Spec Hub"
        lead="API blueprints for Design & Build: import OpenAPI/Swagger, edit & validate contracts, catch breaking changes, see impacted tests, and generate test cases."
      >
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void handleCreateStarter()} disabled={creatingStarter}>
            <FilePlus2 size={15} aria-hidden="true" />
            {creatingStarter ? 'Creating…' : 'Starter blueprint'}
          </Button>
          <Button variant="primary" onClick={() => setImportMode('create')}>
            <FileUp size={15} aria-hidden="true" />
            Import OpenAPI
          </Button>
        </div>
      </PageHead>

      <Note>
        Specifications are stored locally in this browser for this workspace until team cloud storage for Spec Hub is enabled.
      </Note>

      {listState.error && <LoadError what="specifications" error={listState.error} stale={listState.stale} onRetry={listState.reload} />}

      {!listState.data && !listState.error ? (
        <Loading>Loading specifications…</Loading>
      ) : specs.length === 0 ? (
        <EmptyState
          testId="spec-hub-empty"
          icon={FileCode2}
          title="No API specifications yet"
          hint="Import a Swagger 2.0 / OpenAPI 3.0 / 3.1 file, or start with a /api/login blueprint to design, validate, and generate test cases."
          action={{ label: 'Import OpenAPI', onClick: () => setImportMode('create') }}
        />
      ) : (
        <div className="flex flex-col gap-5">
          {/* Spec selector cards */}
          <div className={CARDS}>
            {specs.map((spec) => {
              const selected = spec.id === activeId;
              return (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => setActiveId(spec.id)}
                  className={`${CARD} cursor-pointer ${selected ? 'border-accent/80 ring-1 ring-accent/40' : ''}`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <b className="truncate text-[14px] text-text">{spec.title}</b>
                    <Badge tone={spec.errorCount > 0 ? 'danger' : spec.warningCount > 0 ? 'warning' : 'success'}>
                      {spec.errorCount > 0 ? `${spec.errorCount} err` : spec.warningCount > 0 ? `${spec.warningCount} warn` : 'Valid'}
                    </Badge>
                  </div>
                  <span className="text-[12px] text-muted">
                    v{spec.latestVersion} · Rev {spec.latestRevision} · {spec.operationCount} endpoints
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active spec workspace */}
          {activeDoc && activeRevision && (
            <div className="flex flex-col gap-4">
              <Card size="compact" className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-[16px] font-bold text-text">{activeDoc.title}</h2>
                  <Badge tone="neutral">{activeRevision.snapshot.specVersion}</Badge>
                  <Badge tone="neutral">Rev {activeRevision.revision} / {activeDoc.revisions.length}</Badge>
                  {activeRevision.note && <span className="text-[12px] text-muted">— {activeRevision.note}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="small" onClick={() => setImportMode('revision')}>
                    <FileUp size={13} aria-hidden="true" />
                    Import new revision
                  </Button>
                  <Button
                    size="small"
                    variant="danger"
                    onClick={() => void handleDelete(specs.find((s) => s.id === activeDoc.id)!)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    Delete
                  </Button>
                </div>
              </Card>

              <Tabs name="spec-hub" label="Spec Hub views" tabs={TABS} current={tab} onPick={setTab} />

              <div role="tabpanel" id={`spec-hub-panel-${tab}`} aria-labelledby={`spec-hub-tab-${tab}`}>
                {tab === 'overview' && (
                  <SpecOverviewTab revision={activeRevision} onOpenEditor={() => setTab('editor')} />
                )}
                {tab === 'editor' && (
                  <SpecEditorTab
                    source={activeRevision.source}
                    format={activeRevision.format}
                    snapshot={activeRevision.snapshot}
                    validation={activeRevision.validation}
                    onSaveRevision={handleSaveEditorRevision}
                  />
                )}
                {tab === 'compare' && (
                  <SpecCompareImpactTab
                    workspaceId={workspace.id}
                    spec={activeDoc}
                    onOpenWorkbench={() => go('workbench')}
                  />
                )}
                {tab === 'tests' && (
                  <SpecGenerateTestsTab
                    workspaceId={workspace.id}
                    snapshot={activeRevision.snapshot}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <SpecImportModal
        open={importMode !== null}
        mode={importMode ?? 'create'}
        defaultTitle={importMode === 'revision' ? activeDoc?.title : undefined}
        workspaceId={workspace.id}
        userId={me.id}
        onClose={() => setImportMode(null)}
        onSubmit={handleImportSubmit}
      />
    </>
  );
}
