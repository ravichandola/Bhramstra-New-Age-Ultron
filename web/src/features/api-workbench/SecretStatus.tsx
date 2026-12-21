import { Badge, Button, Note } from '@bhramastra/ui';
import { useState } from 'react';
import { CONNECTION_MESSAGE } from './connectionMessages';
import type { SecretCheck } from './useSecretCheck';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

export const SECRET_MESSAGE = {
  incompatible: 'Update the Bhramastra extension to send requests with authentication.',
  busy: 'Finish the open extension window first.',
  opened: 'Type the value in the extension window that opened.',
  needsUrl: 'Enter a valid request URL to set the secret for its address.',
} as const;

/** Whether this computer holds the secret for the destination, and the button that sets it. */
export function SecretStatus({ name, origin, check, secrets }: {
  name: string;
  origin: string | null;
  check: SecretCheck | null;
  secrets: WorkbenchSecrets | undefined;
}) {
  const [message, setMessage] = useState<string | null>(null);
  if (!secrets) return <p className="m-0 text-[12px] text-muted">Connect the Bhramastra extension to set this secret.</p>;
  if (!origin) return <p className="m-0 text-[12px] text-muted">{SECRET_MESSAGE.needsUrl}</p>;

  const result = check && check.result !== 'checking' ? check.result : null;
  const isSet = result?.status === 'ready' && result.set.includes(name);

  async function setSecret() {
    if (!secrets || !origin) return;
    setMessage(null);
    const outcome = await secrets.setup(origin, name);
    if (outcome === 'opened') setMessage(SECRET_MESSAGE.opened);
    else if (outcome === 'busy') setMessage(SECRET_MESSAGE.busy);
    else if (outcome === 'incompatible') setMessage(SECRET_MESSAGE.incompatible);
    else setMessage(CONNECTION_MESSAGE[outcome]);
  }

  return (
    <div className="flex flex-col gap-2.5" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-wb-line bg-wb-obsidian px-3 py-2.5">
        <span className="min-w-0 flex-1 text-[12.5px] text-wb-muted">For <span className="break-all font-mono text-wb-text">{origin}</span></span>
        {check?.result === 'checking' && !result && <Badge size="small">Checking…</Badge>}
        {result && result.status === 'ready' && (isSet ? <Badge tone="success" size="small">Set on this computer</Badge> : <Badge tone="warning" size="small">Not set</Badge>)}
        <Button size="small" variant={isSet ? 'ghost' : 'primary'} onClick={() => void setSecret()}>{isSet ? 'Change secret…' : 'Set secret…'}</Button>
      </div>
      {result && result.status !== 'ready' && (
        <Note tone="error" icon>{result.status === 'incompatible' ? SECRET_MESSAGE.incompatible : CONNECTION_MESSAGE[result.status]}</Note>
      )}
      {message && <Note icon tone={message === SECRET_MESSAGE.opened || message === SECRET_MESSAGE.busy ? 'info' : 'error'}>{message}</Note>}
    </div>
  );
}
