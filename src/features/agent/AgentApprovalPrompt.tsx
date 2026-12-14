import { useEffect, useRef } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button, buttonClass } from '@bhramastra/ui';
import { useAgentStore } from '../../store/useAgentStore';

/** A pending decision stays above the scroll area, even if another tab is open. */
export function AgentApprovalPrompt() {
  const approval = useAgentStore((s) => s.approval);
  const decideApproval = useAgentStore((s) => s.decideApproval);
  const stop = useAgentStore((s) => s.stop);
  const skipRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!approval) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    skipRef.current?.focus();
    return () => {
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
    };
  }, [approval?.elementId]);

  if (!approval) return null;

  return (
    <section
      role="alertdialog"
      aria-label="Risky action needs your decision"
      aria-describedby="agent-approval-reason"
      data-testid="agent-approval"
      className="shrink-0 border-b border-warning/50 bg-warning/10 px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-warning">
          <ShieldAlert size={15} aria-hidden="true" /> AI Tester needs your decision
        </p>
        <button type="button" onClick={stop} className="min-h-[44px] shrink-0 rounded-[var(--radius-btn)] px-2 text-[12px] font-semibold text-danger hover:bg-danger/10">Stop test</button>
      </div>
      <p id="agent-approval-reason" className="m-0 mt-1 max-h-20 overflow-y-auto text-[12.5px] text-text [overflow-wrap:anywhere]">
        “{approval.name}”: {approval.reason}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button ref={skipRef} type="button" className={buttonClass('ghost', 'default', true)} onClick={() => decideApproval('skip')} data-testid="agent-approve-skip">Skip action</button>
        <Button block onClick={() => decideApproval('allow')} data-testid="agent-approve-allow">Allow action</Button>
      </div>
    </section>
  );
}
