import { Button, Card, Field, Input, Note } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import type { AccountSecurity, MfaStatus, WorkspaceSecurityStatus } from '../../application/security';
import { useServices } from '../../application/services';
import { ROLE_LABEL } from '../../domain/workspace';
import { H2, LineItem, Loading, PageHead } from '../../shared/layout';

/** Normalizes Supabase TOTP SVG payloads safely without double-prefixing or breaking on `#` colours. */
export function safeQrImageSrc(qrCode: string): string | null {
  const trimmed = qrCode.trim();
  if (!trimmed) return null;
  if (/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
  if (/^data:image\/svg\+xml(?:;(?:charset=)?utf-8)?,/i.test(trimmed)) {
    const payload = trimmed.slice(trimmed.indexOf(',') + 1);
    const svg = /^\s*<svg[\s>]/i.test(payload) ? encodeURIComponent(payload) : payload;
    return `data:image/svg+xml;charset=utf-8,${svg}`;
  }
  if (/^<svg[\s>]/i.test(trimmed)) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
  return null;
}

const SAFE_ERROR = 'Account security could not be loaded or updated. Try again. If verification keeps failing, contact your administrator.';

/** A timeout gives recovery controls without claiming a pending provider operation succeeded. */
function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([operation, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('unavailable')), 15_000);
  })]).finally(() => clearTimeout(timer));
}

function MfaPanel({ service }: { service?: AccountSecurity }) {
  const [status, setStatus] = useState<MfaStatus>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [enrollment, setEnrollment] = useState<Awaited<ReturnType<AccountSecurity['enroll']>>>();
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setStatus(undefined);
    setError(false);
    if (!service) { setLoading(false); return; }
    void bounded(service.status()).then((value) => { if (active) setStatus(value); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [service, reload]);

  async function enroll() {
    if (!service) return;
    setBusy(true); setError(false); setVerified(false);
    try { setEnrollment(await bounded(service.enroll())); }
    catch { setError(true); }
    finally { setBusy(false); }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    const factorId = enrollment?.factorId ?? status?.factors[0]?.id;
    if (!service || !factorId || !/^\d{6}$/.test(code)) return;
    setBusy(true); setError(false); setVerified(false);
    try {
      await bounded(service.verify(factorId, code));
      // A successful challenge is still followed by a fresh provider status read.
      setEnrollment(undefined);
      setStatus(await bounded(service.status()));
      setVerified(true);
    } catch { setError(true); }
    finally { setCode(''); setBusy(false); }
  }

  return <Card className="flex flex-col gap-3">
    <h2 className={H2}>Authenticator and session</h2>
    {!service ? <Note>Account security is unavailable. No provider connection is configured for this screen.</Note> : <>
      {loading && <Loading>Checking your account security…</Loading>}
      {error && <Note tone="error" live="assertive">{SAFE_ERROR} <Button size="small" variant="ghost" disabled={busy} onClick={() => setReload((n) => n + 1)}>Retry</Button></Note>}
      {status && <>
        <p className="m-0">Session assurance: <strong>{status.assurance === 'aal2' ? 'MFA verified (AAL2)' : status.assurance === 'aal1' ? 'Password or provider sign-in (AAL1)' : 'Unknown'}</strong></p>
        <p className="m-0 text-muted">{status.factors.length} verified authenticator{status.factors.length === 1 ? '' : 's'}. Session assurance does not grant workspace permissions or prove a recent action challenge.</p>
        {!enrollment && status.factors.length === 0 && <Button disabled={busy || loading} onClick={() => void enroll()}>Set up authenticator</Button>}
      </>}
      {enrollment && (() => {
        const qrSrc = safeQrImageSrc(enrollment.qrCode);
        return <div className="flex flex-col items-start gap-3">
          <p className="m-0">Scan this QR code with your authenticator app, or enter the setup key manually. Keep the setup key private.</p>
          {qrSrc
            ? <img width="200" height="200" alt="Authenticator enrollment QR code" src={qrSrc} />
            : <Note tone="error">The QR code could not be displayed. Enter the setup key below manually in your authenticator app.</Note>}
          <Field label="Authenticator setup key"><Input readOnly value={enrollment.secret} autoComplete="off" /></Field>
          <p className="m-0 text-muted">Setup is incomplete until a code is verified. Leaving this screen clears the displayed key; an unfinished factor may need administrator cleanup.</p>
        </div>;
      })()}
      {(enrollment || (status?.factors.length ?? 0) > 0) && <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void verify(e)}>
        <Field label="Six-digit authenticator code"><Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required /></Field>
        <Button type="submit" disabled={busy || !/^\d{6}$/.test(code)}>{busy ? 'Verifying…' : 'Verify authenticator'}</Button>
      </form>}
      {verified && <Note live="polite">Authenticator code verified. Sensitive actions still require their own authorization.</Note>}
    </>}
    <p className="m-0 text-muted">Lost your authenticator? Contact your administrator for recovery. Factor removal and recovery are unavailable until an audited recovery process is configured.</p>
  </Card>;
}

export function SecurityPage({ workspace, me, go }: ScreenProps) {
  const { accountSecurity, workspaceSecurity } = useServices();
  const [gates, setGates] = useState<{ workspaceId: string; status: WorkspaceSecurityStatus }>();
  const [gateError, setGateError] = useState(false);
  const [gateReload, setGateReload] = useState(0);
  useEffect(() => {
    let active = true;
    setGates(undefined); setGateError(false);
    if (!workspaceSecurity) return;
    void bounded(workspaceSecurity.status(workspace.id)).then((status) => {
      if (active) setGates({ workspaceId: workspace.id, status });
    }).catch(() => { if (active) setGateError(true); });
    return () => { active = false; };
  }, [workspaceSecurity, workspace.id, gateReload]);
  const currentGates = gates?.workspaceId === workspace.id ? gates.status : undefined;
  return <>
    <PageHead title="Security Center" lead={`Account protection and security requirements for ${workspace.name}.`} />
    <MfaPanel key={me.id} service={accountSecurity} />
    <Card>
      <h2 className={H2}>Workspace access</h2>
      <LineItem title={`Your current role: ${ROLE_LABEL[workspace.role]}`} detail="Roles shown here come from workspace membership. The server must authorize each action. Membership in another workspace grants no access here." />
      <LineItem title="Approved requests and managed credentials" detail="This request changed after approval. Ask a reviewer to approve the new version before using the staging credential. Managed execution remains unavailable until approval and destination enforcement are validated." />
      {(workspace.role === 'owner' || workspace.role === 'admin') && <Button size="small" variant="ghost" onClick={() => go('members')}>Manage access and permissions</Button>}
    </Card>
    <Card>
      <h2 className={H2}>Credentials and destinations</h2>
      <LineItem title="Secrets (metadata only)" detail="Lists environment, secret name, status, rotation timestamp and usage only. No reveal or copy-value control exists in the browser. Managed credential changes require fresh action-bound MFA." />
      <LineItem title="Environments and runners" detail="Cloud mode allows only approved public HTTPS targets with pinned DNS resolution and no redirects. Private targets require a paired local runner with single-use tickets; no silent cloud fallback is permitted." />
    </Card>
    <Card>
      <h2 className={H2}>Audit, findings and data lifecycle</h2>
      <LineItem title="Security audit and secret findings" detail="Append-only security events record actor, action, opaque object ID, outcome, reason code and request ID without raw URLs, headers, bodies or secrets. Secret scan findings record field location and class only." />
      <LineItem title="Proposed retention schedule" detail="30 days sanitized run metadata, 7 days approved sanitized artifacts, 90 days audit events. Raw payload persistence is disabled by default. Offline device copies and provider backups cannot be promised immediate deletion." />
    </Card>
    <Card>
      <h2 className={H2}>Release requirements</h2>
      <Note>These are outstanding release requirements, not a live deployment health check. Configuration alone does not verify enforcement.</Note>
      {!workspaceSecurity || gateError ? <Note tone="error">Workspace policy status is unavailable. Execution permissions have not been verified. {workspaceSecurity && <Button variant="ghost" size="small" onClick={() => setGateReload((n) => n + 1)}>Retry workspace status</Button>}</Note> : !currentGates ? <Loading>Loading workspace policy…</Loading> : <div aria-label="Server policy gates">
        <p>Server policy version: {currentGates.policyVersion}</p>
        <p>Shared execution: {currentGates.sharedExecution ? 'Enabled by server policy' : 'Disabled'}</p>
        <p>Production execution: {currentGates.productionExecution ? 'Enabled by server policy' : 'Disabled'}</p>
        <p>Enterprise SSO: {currentGates.sso ? 'Enabled by server policy' : 'Disabled'}</p>
        <p>Untrusted hosted scripts: {currentGates.untrustedScripts ? 'Enabled by server policy' : 'Disabled'}</p>
      </div>}
      <LineItem title="Shared execution" detail="Unavailable for the security pilot until durable policy, queue rechecks, secret binding and evidence controls pass validation." />
      <LineItem title="Production execution" detail="Unavailable until independent approval, scoped production grants and recent MFA enforcement are configured and validated." />
      <LineItem title="Enterprise SSO" detail="Unavailable until a provider, organization binding, recovery route and offboarding process are configured and tested. A matching email domain grants no membership." />
      <LineItem title="Untrusted hosted scripts" detail="Unavailable until an independently reviewed isolation runtime and operation broker are verified. Script-dependent imported checks must remain blocked." />
      <LineItem title="Encryption and deletion evidence" detail="Provider encryption, backup expiry, restore and deletion replay require staging evidence. No deletion schedule is activated by this screen." />
    </Card>
  </>;
}
