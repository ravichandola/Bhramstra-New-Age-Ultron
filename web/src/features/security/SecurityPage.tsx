import { Badge, Button, Card, Field, Input, KpiTile, Note } from '@bhramastra/ui';
import { useEffect, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import type { AccountSecurity, MfaStatus, WorkspaceSecurityStatus } from '../../application/security';
import { useServices } from '../../application/services';
import { ROLE_LABEL } from '../../domain/workspace';
import { GRID2, H2, HEAD, LineItem, LoadError, Loading, PageHead, ROW } from '../../shared/layout';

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

const SAFE_ERROR =
  'Account security could not be loaded or updated. Try again. If verification keeps failing, contact your administrator.';

/** A timeout gives recovery controls without claiming a pending provider operation succeeded. */
function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('unavailable')), 15_000);
    }),
  ]).finally(() => clearTimeout(timer));
}

function assuranceLabel(assurance: MfaStatus['assurance']): string {
  if (assurance === 'aal2') return 'MFA verified (AAL2)';
  if (assurance === 'aal1') return 'Password or provider sign-in (AAL1)';
  return 'Unknown';
}

function assuranceTone(assurance: MfaStatus['assurance']): 'success' | 'warning' | 'neutral' {
  if (assurance === 'aal2') return 'success';
  if (assurance === 'aal1') return 'warning';
  return 'neutral';
}

function MfaPanel({
  service,
  onStatus,
}: {
  service?: AccountSecurity;
  onStatus?: (status: MfaStatus | undefined) => void;
}) {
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
    onStatus?.(undefined);
    setError(false);
    if (!service) {
      setLoading(false);
      return;
    }
    void bounded(service.status())
      .then((value) => {
        if (!active) return;
        setStatus(value);
        onStatus?.(value);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [service, reload, onStatus]);

  async function enroll() {
    if (!service) return;
    setBusy(true);
    setError(false);
    setVerified(false);
    try {
      setEnrollment(await bounded(service.enroll()));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    const factorId = enrollment?.factorId ?? status?.factors[0]?.id;
    if (!service || !factorId || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError(false);
    setVerified(false);
    try {
      await bounded(service.verify(factorId, code));
      // A successful challenge is still followed by a fresh provider status read.
      setEnrollment(undefined);
      const refreshed = await bounded(service.status());
      setStatus(refreshed);
      onStatus?.(refreshed);
      setVerified(true);
    } catch {
      setError(true);
    } finally {
      setCode('');
      setBusy(false);
    }
  }

  const qrSrc = enrollment ? safeQrImageSrc(enrollment.qrCode) : null;

  return (
    <Card as="section" aria-labelledby="h-mfa">
      <div className={HEAD}>
        <h2 id="h-mfa" className={H2}>Authenticator and session</h2>
        {status ? (
          <Badge tone={assuranceTone(status.assurance)} mono>{status.assurance.toUpperCase()}</Badge>
        ) : !service ? (
          <Badge tone="neutral">Unavailable</Badge>
        ) : null}
      </div>

      {!service ? (
        <Note>Account security is unavailable. No provider connection is configured for this screen.</Note>
      ) : (
        <>
          {loading && <Loading>Checking your account security…</Loading>}
          {error && (
            <LoadError
              what="account security"
              error={SAFE_ERROR}
              onRetry={() => setReload((n) => n + 1)}
            />
          )}
          {status && (
            <LineItem
              title={
                <>
                  Session assurance:{' '}
                  <span>{assuranceLabel(status.assurance)}</span>
                </>
              }
              detail={`${status.factors.length} verified authenticator${status.factors.length === 1 ? '' : 's'}. Session assurance does not grant workspace permissions or prove a recent action challenge.`}
            >
              {!enrollment && status.factors.length === 0 && (
                <Button variant="primary" disabled={busy || loading} onClick={() => void enroll()}>
                  Set up authenticator
                </Button>
              )}
            </LineItem>
          )}
          {enrollment && (
            <div className="flex flex-col items-start gap-3 rounded-[var(--radius-card)] border border-line bg-bg p-4">
              <p className="m-0 text-[13px] text-muted">
                Scan this QR code with your authenticator app, or enter the setup key manually. Keep the setup key private.
              </p>
              {qrSrc ? (
                <div className="rounded-[var(--radius-card)] border border-line bg-card p-3">
                  <img
                    width="200"
                    height="200"
                    className="block rounded-lg"
                    alt="Authenticator enrollment QR code"
                    src={qrSrc}
                  />
                </div>
              ) : (
                <Note tone="error">
                  The QR code could not be displayed. Enter the setup key below manually in your authenticator app.
                </Note>
              )}
              <Field label="Authenticator setup key" id="mfa-setup-key" className="w-full max-w-sm">
                <Input
                  readOnly
                  value={enrollment.secret}
                  autoComplete="off"
                  className="font-mono text-[13px]"
                />
              </Field>
              <p className="m-0 text-[12.5px] text-muted">
                Setup is incomplete until a code is verified. Leaving this screen clears the displayed key; an unfinished factor may need administrator cleanup.
              </p>
            </div>
          )}
          {(enrollment || (status?.factors.length ?? 0) > 0) && (
            <form className={ROW} onSubmit={(e) => void verify(e)}>
              <Field label="Six-digit authenticator code" id="mfa-code" className="w-52">
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  className="font-mono tracking-[0.2em]"
                  required
                />
              </Field>
              <Button variant="primary" type="submit" disabled={busy || !/^\d{6}$/.test(code)}>
                {busy ? 'Verifying…' : 'Verify authenticator'}
              </Button>
            </form>
          )}
          {verified && (
            <Note tone="success" live="polite">
              Authenticator code verified. Sensitive actions still require their own authorization.
            </Note>
          )}
        </>
      )}

      <p className="m-0 border-t border-line/70 pt-3 text-[12.5px] text-muted">
        Lost your authenticator? Contact your administrator for recovery. Factor removal and recovery are unavailable until an audited recovery process is configured.
      </p>
    </Card>
  );
}

function GateRow({
  title,
  enabled,
  detail,
}: {
  title: string;
  enabled?: boolean;
  detail: string;
}) {
  const statusText = enabled === undefined ? 'Unverified' : enabled ? 'Enabled by server policy' : 'Disabled';
  const tone = enabled === undefined ? 'warning' : enabled ? 'success' : 'neutral';
  return (
    <LineItem title={`${title}: ${statusText}`} detail={detail}>
      <Badge tone={tone} size="small">{enabled === undefined ? 'Pending' : enabled ? 'Enabled' : 'Disabled'}</Badge>
    </LineItem>
  );
}

export function SecurityPage({ workspace, me, go }: ScreenProps) {
  const { accountSecurity, workspaceSecurity } = useServices();
  const [mfaStatus, setMfaStatus] = useState<MfaStatus>();
  const [gates, setGates] = useState<{ workspaceId: string; status: WorkspaceSecurityStatus }>();
  const [gateError, setGateError] = useState(false);
  const [gateReload, setGateReload] = useState(0);

  useEffect(() => {
    let active = true;
    setGates(undefined);
    setGateError(false);
    if (!workspaceSecurity) return;
    void bounded(workspaceSecurity.status(workspace.id))
      .then((status) => {
        if (active) setGates({ workspaceId: workspace.id, status });
      })
      .catch(() => {
        if (active) setGateError(true);
      });
    return () => {
      active = false;
    };
  }, [workspaceSecurity, workspace.id, gateReload]);

  const currentGates = gates?.workspaceId === workspace.id ? gates.status : undefined;
  const enabledGatesCount = currentGates
    ? [
        currentGates.sharedExecution,
        currentGates.productionExecution,
        currentGates.sso,
        currentGates.untrustedScripts,
      ].filter(Boolean).length
    : undefined;

  return (
    <>
      <PageHead
        title="Security Center"
        lead={`Account protection and security requirements for ${workspace.name}.`}
      >
        <Badge tone={currentGates ? 'accent' : 'neutral'} mono={Boolean(currentGates)}>
          {currentGates ? `Server policy version: ${currentGates.policyVersion}` : 'Policy unavailable'}
        </Badge>
      </PageHead>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
        <KpiTile
          value={mfaStatus ? mfaStatus.assurance.toUpperCase() : '–'}
          label="Session assurance"
          hint={mfaStatus ? (mfaStatus.assurance === 'aal2' ? 'Verified TOTP session' : 'Single-factor session') : 'Provider status pending'}
        />
        <KpiTile
          value={mfaStatus ? mfaStatus.factors.length : '–'}
          label="Verified authenticators"
          hint="TOTP factors on this account"
        />
        <KpiTile
          value={currentGates ? `v${currentGates.policyVersion}` : '–'}
          label="Policy version"
          hint="Reported by server RPC"
        />
        <KpiTile
          value={enabledGatesCount !== undefined ? `${enabledGatesCount} / 4` : '–'}
          label="Release gates active"
          hint="Pilot gates remain closed"
        />
      </div>

      <div className={GRID2}>
        <MfaPanel key={me.id} service={accountSecurity} onStatus={setMfaStatus} />

        <Card as="section" aria-labelledby="h-access">
          <div className={HEAD}>
            <h2 id="h-access" className={H2}>Workspace access</h2>
            <Badge tone="accent">{ROLE_LABEL[workspace.role]}</Badge>
          </div>
          <LineItem
            title={`Your current role: ${ROLE_LABEL[workspace.role]}`}
            detail="Roles shown here come from workspace membership. The server must authorize each action. Membership in another workspace grants no access here."
          />
          <LineItem
            title="Approved requests and managed credentials"
            detail="This request changed after approval. Ask a reviewer to approve the new version before using the staging credential. Managed execution remains unavailable until approval and destination enforcement are validated."
          >
            <Badge tone="warning" size="small">Review required</Badge>
          </LineItem>
          {(workspace.role === 'owner' || workspace.role === 'admin') && (
            <div className="pt-1">
              <Button size="small" variant="ghost" onClick={() => go('members')}>
                Manage access and permissions
              </Button>
            </div>
          )}
        </Card>
      </div>

      <Card as="section" aria-labelledby="h-gates">
        <div className={HEAD}>
          <h2 id="h-gates" className={H2}>Release requirements</h2>
          <Badge tone="neutral" size="small">Fail-closed</Badge>
        </div>
        <Note>
          These are outstanding release requirements, not a live deployment health check. Configuration alone does not verify enforcement.
        </Note>
        {!workspaceSecurity || gateError ? (
          <Note tone="error">
            <span className="flex flex-wrap items-center justify-between gap-3">
              <span>Workspace policy status is unavailable. Execution permissions have not been verified.</span>
              {workspaceSecurity && (
                <Button variant="ghost" size="small" onClick={() => setGateReload((n) => n + 1)}>
                  Retry workspace status
                </Button>
              )}
            </span>
          </Note>
        ) : !currentGates ? (
          <Loading>Loading workspace policy…</Loading>
        ) : null}

        <GateRow
          title="Shared execution"
          enabled={currentGates?.sharedExecution}
          detail="Unavailable for the security pilot until durable policy, queue rechecks, secret binding and evidence controls pass validation."
        />
        <GateRow
          title="Production execution"
          enabled={currentGates?.productionExecution}
          detail="Unavailable until independent approval, scoped production grants and recent MFA enforcement are configured and validated."
        />
        <GateRow
          title="Enterprise SSO"
          enabled={currentGates?.sso}
          detail="Unavailable until a provider, organization binding, recovery route and offboarding process are configured and tested. A matching email domain grants no membership."
        />
        <GateRow
          title="Untrusted hosted scripts"
          enabled={currentGates?.untrustedScripts}
          detail="Unavailable until an independently reviewed isolation runtime and operation broker are verified. Script-dependent imported checks must remain blocked."
        />
        <LineItem
          title="Encryption and deletion evidence"
          detail="Provider encryption, backup expiry, restore and deletion replay require staging evidence. No deletion schedule is activated by this screen."
        >
          <Badge tone="warning" size="small">Staging pending</Badge>
        </LineItem>
      </Card>

      <div className={GRID2}>
        <Card as="section" aria-labelledby="h-creds">
          <div className={HEAD}>
            <h2 id="h-creds" className={H2}>Credentials and destinations</h2>
            <Badge tone="neutral" size="small">Protected</Badge>
          </div>
          <LineItem
            title="Secrets (metadata only)"
            detail="Lists environment, secret name, status, rotation timestamp and usage only. No reveal or copy-value control exists in the browser. Managed credential changes require fresh action-bound MFA."
          >
            <Badge tone="accent" size="small">No reveal</Badge>
          </LineItem>
          <LineItem
            title="Environments and runners"
            detail="Cloud mode allows only approved public HTTPS targets with pinned DNS resolution and no redirects. Private targets require a paired local runner with single-use tickets; no silent cloud fallback is permitted."
          >
            <Badge tone="accent" size="small">HTTPS only</Badge>
          </LineItem>
        </Card>

        <Card as="section" aria-labelledby="h-lifecycle">
          <div className={HEAD}>
            <h2 id="h-lifecycle" className={H2}>Audit, findings and data lifecycle</h2>
            <Badge tone="neutral" size="small">Draft policy</Badge>
          </div>
          <LineItem
            title="Security audit and secret findings"
            detail="Append-only security events record actor, action, opaque object ID, outcome, reason code and request ID without raw URLs, headers, bodies or secrets. Secret scan findings record field location and class only."
          >
            <Badge tone="success" size="small">Append-only</Badge>
          </LineItem>
          <LineItem
            title="Proposed retention schedule"
            detail="30 days sanitized run metadata, 7 days approved sanitized artifacts, 90 days audit events. Raw payload persistence is disabled by default. Offline device copies and provider backups cannot be promised immediate deletion."
          >
            <Badge tone="neutral" size="small" mono>30d / 7d / 90d</Badge>
          </LineItem>
        </Card>
      </div>
    </>
  );
}
