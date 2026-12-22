import { useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { PageHead, Tabs } from '../../shared/layout';
import { CoverageView } from './CoverageView';
import { EvidencePanel } from './EvidencePanel';

type Tab = 'evidence' | 'coverage';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'evidence', label: 'Evidence' },
  { id: 'coverage', label: 'Coverage' },
];

export function EvidencePage({ workspace }: ScreenProps) {
  const [tab, setTab] = useState<Tab>('evidence');
  return (
    <>
      <PageHead
        title="API evidence"
        lead="See which API operations a recorded browser step called, review the match, and see which operations have no test yet."
      />
      <Tabs name="evidence" label="Evidence views" tabs={TABS} current={tab} onPick={setTab} />
      <div role="tabpanel" id={`evidence-panel-${tab}`} aria-labelledby={`evidence-tab-${tab}`} className="flex flex-col gap-4">
        {tab === 'evidence' ? <EvidencePanel workspaceId={workspace.id} /> : <CoverageView workspaceId={workspace.id} />}
      </div>
    </>
  );
}
