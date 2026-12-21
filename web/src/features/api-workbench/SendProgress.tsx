import { Note } from '@bhramastra/ui';
import type { WorkbenchRefusal } from '../../application/ports';
import { CONNECTION_MESSAGE } from './connectionMessages';
import type { WorkbenchSend } from './useWorkbenchSend';

const REFUSAL: Record<WorkbenchRefusal, string> = {
  sign_in_required: CONNECTION_MESSAGE.sign_in_required,
  account_mismatch: CONNECTION_MESSAGE.account_mismatch,
  workspace_unavailable: CONNECTION_MESSAGE.workspace_unavailable,
  check_failed: CONNECTION_MESSAGE.check_failed,
  incompatible: CONNECTION_MESSAGE.incompatible,
  invalid_request: 'The extension could not accept this request.',
  busy: 'The extension is already sending several requests. Wait for one to finish.',
  approval_denied: 'The destination was not approved, so nothing was sent.',
  approval_timeout: 'The destination was not approved in time, so nothing was sent.',
  approval_busy: 'Another destination is waiting for approval in the extension. Finish that first.',
};

/** What is happening to the send right now. The response itself is shown by the response viewer. */
export function SendProgress({ send }: { send: WorkbenchSend }) {
  const { state } = send;
  switch (state.phase) {
    case 'connecting': return <Note live="polite">Connecting to the extension…</Note>;
    case 'approval': return <Note live="polite">Approve {state.origin} in the Bhramastra window to send this request.</Note>;
    case 'sending': return <Note live="polite">Sending…</Note>;
    case 'refused': return <Note tone="error" live="assertive">{state.reason ? REFUSAL[state.reason] : REFUSAL.check_failed}</Note>;
    case 'interrupted': return <Note tone="error" live="assertive">The extension stopped before the request finished. It may have reached the API.</Note>;
    case 'unavailable': return <Note tone="error" live="assertive">{CONNECTION_MESSAGE.unavailable}</Note>;
    case 'incompatible': return <Note tone="error" live="assertive">{CONNECTION_MESSAGE.incompatible}</Note>;
    case 'invalid': return <Note tone="error" live="assertive">This request is too large for the browser runner. Shorten the URL, rows or body.</Note>;
    default: return null;
  }
}
