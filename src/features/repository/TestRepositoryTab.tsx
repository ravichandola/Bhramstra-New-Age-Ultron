import { Badge, Button, PAGE_TITLE } from '@bhramastra/ui';
import { ExternalLink, Library } from 'lucide-react';
import { useState } from 'react';
import { casesListLink, openAdminConsole } from '../../backend/adminConsole';
import { useFeature } from '../../store/useFeatureStore';
import { useSessionStore } from '../../store/useSessionStore';
import { useSyncStore } from '../../store/useSyncStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { ApiSuitePanel } from '../apiSuite/ApiSuitePanel';
import { takeSuiteToOpen } from '../apiSuite/openSuite';
import { AutomationSuitePanel } from './AutomationSuitePanel';
import { BlocksPanel } from './BlocksPanel';
import { ElementLibraryPanel } from './ElementLibraryPanel';
import { ManualSuitePanel } from './ManualSuitePanel';

type Kind = 'manual' | 'automation' | 'api' | 'elements' | 'blocks';

const SEGMENTS: { id: Kind; label: string }[] = [
  { id: 'manual', label: 'Manual suite' },
  { id: 'automation', label: 'Automation suite' },
  { id: 'api', label: 'API suites' },
  { id: 'elements', label: 'Elements' },
  { id: 'blocks', label: 'Blocks' },
];

/**
 * Test Repository: authorized test cases, grouped into manual suites (run by hand) and automation
 * suites (run with Playwright), and what test cases share: elements they act on and reusable blocks of steps.
 * Authorizing stays in Review; only authorized test cases appear here.
 */
export function TestRepositoryTab() {
  // Arriving from an import lands on the suite it made.
  const [apiSuite] = useState(() => takeSuiteToOpen());
  const [picked, setKind] = useState<Kind>(apiSuite ? 'api' : 'manual');
  const canApi = useFeature('apiSuites');
  const kind = picked === 'api' && !canApi ? 'manual' : picked;
  const authorized = useTestCaseStore((s) => s.testCases.filter((t) => t.status === 'approved').length);
  const waiting = useTestCaseStore((s) => s.testCases.filter((t) => t.status !== 'approved').length);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  const workspaceId = useSyncStore((s) => s.workspaceId);
  const tcmUrl = workspaceId ? casesListLink(workspaceId) : null;

  return (
    <section aria-label="Test repository" data-testid="repo-section" className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2`}>
          <Library size={17} className="text-accent-text" aria-hidden="true" /> Test repository
        </h1>
        <div className="flex items-center gap-2">
          {tcmUrl && (
            <Button
              className="!min-h-[32px] !px-2.5 !text-[12px]"
              data-testid="repo-tcm-open"
              onClick={() => openAdminConsole(tcmUrl)}
            >
              <ExternalLink size={13} aria-hidden="true" /> Test Case Management
            </Button>
          )}
          <Badge mono title="Authorized test cases" data-testid="repo-count">{authorized}</Badge>
        </div>
      </header>

      <div role="tablist" aria-label="Repository view" className="grid grid-cols-2 gap-1 [&>button:last-child:nth-child(odd)]:col-span-2 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {SEGMENTS.filter((s) => canApi || s.id !== 'api').map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`repo-tab-${s.id}`}
            aria-selected={kind === s.id}
            aria-controls={`repo-panel-${s.id}`}
            data-testid={`repo-tab-${s.id}`}
            className={`min-h-[44px] rounded-[calc(var(--radius-btn)-2px)] px-3 text-[13px] font-semibold transition-colors ${kind === s.id ? 'bg-accent/15 text-accent-text' : 'text-muted hover:text-text'}`}
            onClick={() => setKind(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {waiting > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[12px] text-muted" data-testid="repo-waiting">
          {waiting} {waiting === 1 ? 'test case is' : 'test cases are'} waiting for authorization in Review.
          <Button className="!min-h-[32px] !px-3 !text-[12px]" onClick={() => setActiveTab('review')}>Open Review</Button>
        </p>
      )}

      <div role="tabpanel" id={`repo-panel-${kind}`} aria-labelledby={`repo-tab-${kind}`}>
        {kind === 'api' ? <ApiSuitePanel initialId={apiSuite} /> : kind === 'manual' ? <ManualSuitePanel /> : kind === 'automation' ? <AutomationSuitePanel /> : kind === 'elements' ? <ElementLibraryPanel /> : <BlocksPanel />}
      </div>
    </section>
  );
}
