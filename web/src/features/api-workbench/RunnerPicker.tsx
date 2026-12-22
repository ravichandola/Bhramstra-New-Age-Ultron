import { Button } from '@bhramastra/ui';
import { useId, useState } from 'react';
import { RunnersDrawer } from './RunnersDrawer';
import type { WorkbenchSend } from './useWorkbenchSend';

/**
 * Chooses where Send runs from. The Computer runner is listed only while the companion answers; with an extension
 * that cannot list runners there is nothing to choose and nothing is shown.
 */
export function RunnerPicker({ send }: { send?: WorkbenchSend }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const runners = send?.runners ?? [];
  if (!send || !send.chooseRunner || runners.length === 0) return null;
  const companionReady = runners.some((r) => r.runner === 'companion' && r.state === 'ready');

  return (
    <>
      <label htmlFor={id} className="sr-only">Send from</label>
      <select
        id={id}
        value={send.runner ?? 'browser'}
        disabled={send.busy || !companionReady}
        onChange={(e) => send.chooseRunner?.(e.target.value === 'companion' ? 'companion' : 'browser')}
        title={companionReady ? 'Where this request is sent from' : 'Install the companion to send from this computer'}
        className="h-9 rounded-xl border border-wb-line bg-wb-obsidian px-2 text-[12px] text-wb-text disabled:opacity-60"
      >
        <option value="browser">Browser</option>
        {companionReady && <option value="companion">This computer</option>}
      </select>
      <Button size="small" variant="ghost" onClick={() => setOpen(true)}>
        {companionReady ? 'Compare runners' : 'Install the companion'}
      </Button>
      {open && <RunnersDrawer runners={runners} onClose={() => setOpen(false)} {...(send.refreshRunners ? { onRefresh: send.refreshRunners } : {})} />}
    </>
  );
}
