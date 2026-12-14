import { useEffect } from 'react';
import { terminalName } from '../../companion/installCommand';
import { CopyTextButton } from '../export/CopyTextButton';

export const CONNECT_CHECK_MS = 4000;

/** The setup steps, shown until the companion answers. It keeps checking, so there is no button to press. */
export function CompanionInstallCard({ command, onCheck }: { command: string; onCheck: () => void }) {
  useEffect(() => {
    const timer = setInterval(onCheck, CONNECT_CHECK_MS);
    return () => clearInterval(timer);
  }, [onCheck]);

  return (
    <div data-testid="companion-install-hint" className="flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-card px-2.5 py-2 text-[11.5px]">
      <p className="m-0 text-muted">
        One-time setup for running test suites: open <strong>{terminalName(command)}</strong>, paste this and press Enter. This panel connects on its own.
      </p>
      <div className="flex items-center justify-between gap-2">
        <code className="min-w-0 break-all font-mono text-[11px] text-text">{command}</code>
        <CopyTextButton text={command} label="Copy install command" testId="copy-companion-install-cmd" />
      </div>
    </div>
  );
}
