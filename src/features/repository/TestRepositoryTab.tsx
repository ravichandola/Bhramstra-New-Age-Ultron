import { Badge, Button, PAGE_TITLE } from '@bhramastra/ui';
import { ExternalLink, Library } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { casesListLink, openAdminConsole } from '../../backend/adminConsole';
import { useSessionStore } from '../../store/useSessionStore';
import { useSyncStore } from '../../store/useSyncStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { AutomationSuitePanel } from './AutomationSuitePanel';
import { BlocksPanel } from './BlocksPanel';
import { ElementLibraryPanel } from './ElementLibraryPanel';
import { ManualSuitePanel } from './ManualSuitePanel';

type Kind = 'manual' | 'automation' | 'elements' | 'blocks';

const SEGMENTS: { id: Kind; label: string }[] = [
  { id: 'manual', label: 'Manual suite' },
  { id: 'automation', label: 'Automation suite' },
  { id: 'elements', label: 'Elements' },
  { id: 'blocks', label: 'Blocks' },
];

/**
 * Test Repository: authorized test cases, grouped into manual suites (run by hand) and automation
 * suites (run with Playwright), and what test cases share: elements they act on and reusable blocks of steps.
 * Authorizing stays in Review; only authorized test cases appear here.
 */
export function TestRepositoryTab() {
  const [kind, setKind] = useState<Kind>('manual');
  const authorized = useTestCaseStore((s) => s.testCases.filter((t) => t.status === 'approved').length);
  const waiting = useTestCaseStore((s) => s.testCases.filter((t) => t.status !== 'approved').length);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  const workspaceId = useSyncStore((s) => s.workspaceId);
  const tcmUrl = workspaceId ? casesListLink(workspaceId) : null;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  /** Same pattern as the bottom nav: arrows move and select, Home and End jump, only the selected tab is in the Tab order. */
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SEGMENTS.findIndex((s) => s.id === kind);
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % SEGMENTS.length; break;
      case 'ArrowLeft': next = (index - 1 + SEGMENTS.length) % SEGMENTS.length; break;
      case 'Home': next = 0; break;
      case 'End': next = SEGMENTS.length - 1; break;
      default: return;
    }
    const target = SEGMENTS[next];
    if (!target) return;
    event.preventDefault();
    setKind(target.id);
    tabRefs.current[next]?.focus();
  };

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

      <div role="tablist" aria-label="Repository view" onKeyDown={onTabKeyDown} className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {SEGMENTS.map((s, i) => (
          <button
            key={s.id}
            ref={(el) => { tabRefs.current[i] = el; }}
            tabIndex={kind === s.id ? 0 : -1}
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
        {kind === 'manual' ? <ManualSuitePanel /> : kind === 'automation' ? <AutomationSuitePanel /> : kind === 'elements' ? <ElementLibraryPanel /> : <BlocksPanel />}
      </div>
    </section>
  );
}
