import { Badge, Button, Card, Field, Input, Note } from '@bhramastra/ui';
import {
  Code2,
  Database,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  ScrollText,
  Server,
  ShieldAlert,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { ScreenProps } from '../../application/screen';
import type { AccountSecurity, MfaStatus, WorkspaceSecurityStatus } from '../../application/security';
import { useServices } from '../../application/services';
import { ROLE_LABEL } from '../../domain/workspace';
import { H2, Loading, PageHead, ROW } from '../../shared/layout';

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

function IconChip({ icon: Icon, tone = 'neutral' }: { icon: LucideIcon; tone?: 'accent' | 'neutral' | 'danger' | 'success' | 'warning' }) {
  const colors: Record<typeof tone, string> = {
    accent: 'border-accent/25 bg-accent/10 text-accent-text',
    danger: 'border-danger/25 bg-danger/10 text-danger',
    success: 'border-success/25 bg-success/10 text-success',
    warning: 'border-warning/25 bg-warning/10 text-warning',
    neutral: 'border-line bg-bg text-muted',
  };
  return (
    <span className={`inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border ${colors[tone]}`} aria-hidden="true">
      <Icon size={17} />
    </span>
  );
}

function SectionHead({
  id,
  icon,
  tone = 'neutral',
  title,
  badge,
}: {
  id: string;
  icon: LucideIcon;
  tone?: 'accent' | 'neutral' | 'danger' | 'success' | 'warning';
  title: string;
  badge?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <IconChip icon={icon} tone={tone} />
        <h2 id={id} className={H2}>{title}</h2>
      </div>
      {badge}
    </div>
  );
}

function StatTile({
  icon,
  tone = 'neutral',
  value,
  label,
  hint,
}: {
  icon: LucideIcon;
  tone?: 'accent' | 'neutral' | 'danger' | 'success' | 'warning';
  value: ReactNode;
  label: string;
  hint: string;
}) {
  return (
    <Card size="compact">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-muted">{label}</span>
        <IconChip icon={icon} tone={tone} />
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="font-[family-name:var(--font-brand)] text-[30px] font-bold leading-none tabular-nums text-text">
          {value}
        </span>
        <span className="text-[12px] text-muted">{hint}</span>
      </div>
    </Card>
  );
}

function InfoPanel({
  title,
  detail,
  badge,
}: {
  title: ReactNode;
  detail: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[var(--radius-card)] border border-line bg-bg/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-text">{title}</span>
        {badge}
      </div>
      <p className="m-0 text-[12.5px] leading-[1.55] text-muted">{detail}</p>
    </div>
  );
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
    <Card as="section" aria-labelledby="h-mfa" className="h-full">
      <SectionHead
        id="h-mfa"
        icon={KeyRound}
        tone={status?.assurance === 'aal2' ? 'success' : status?.assurance === 'aal1' ? 'warning' : 'neutral'}
        title="Authenticator and session"
        badge={
          status ? (
            <Badge tone={assuranceTone(status.assurance)} mono>{status.assurance.toUpperCase()}</Badge>
          ) : !service ? (
            <Badge tone="neutral">Unavailable</Badge>
          ) : null
        }
      />

      {!service ? (
        <div className="rounded-[var(--radius-card)] border border-line bg-bg/60 p-3.5">
          <Note icon>Account security is unavailable. No provider connection is configured for this screen.</Note>
        </div>
      ) : (
        <>
          {loading && <Loading>Checking your account security…</Loading>}
          {error && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-danger/35 bg-danger/5 px-3.5 py-3">
              <Note tone="error" icon live="assertive">{SAFE_ERROR}</Note>
              <Button size="small" variant="ghost" disabled={busy} onClick={() => setReload((n) => n + 1)}>
                <RefreshCw size={14} aria-hidden="true" />
                Retry
              </Button>
            </div>
          )}
          {status && (
            <div className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-bg/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[14px] font-semibold text-text">
                    {assuranceLabel(status.assurance)}
                  </p>
                  <p className="m-0 mt-0.5 text-[12.5px] text-muted">
                    {status.factors.length} verified authenticator{status.factors.length === 1 ? '' : 's'}. Session assurance alone does not grant workspace permissions.
                  </p>
                </div>
                {!enrollment && status.factors.length === 0 && (
                  <Button variant="primary" size="small" disabled={busy || loading} onClick={() => void enroll()}>
                    Set up authenticator
                  </Button>
                )}
              </div>
            </div>
          )}
          {enrollment && (
            <div className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-accent/25 bg-bg/60 p-4 sm:flex-row sm:items-start">
              <div className="shrink-0">
                {qrSrc ? (
                  <div className="rounded-[var(--radius-card)] border border-line bg-card p-2.5">
                    <img
                      width="168"
                      height="168"
                      className="block rounded-md"
                      alt="Authenticator enrollment QR code"
                      src={qrSrc}
                    />
                  </div>
                ) : (
                  <Note tone="error" icon>
                    The QR code could not be displayed. Enter the setup key manually.
                  </Note>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <p className="m-0 text-[13px] leading-[1.5] text-muted">
                  Scan this QR code with your authenticator app, or copy the setup key below. Keep the key private.
                </p>
                <Field label="Authenticator setup key" id="mfa-setup-key">
                  <Input
                    readOnly
                    value={enrollment.secret}
                    autoComplete="off"
                    className="font-mono text-[12.5px]"
                  />
                </Field>
                <p className="m-0 text-[12px] text-muted">
                  Leaving this screen clears the displayed key. Setup completes only after a valid 6-digit code is verified.
                </p>
              </div>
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
            <div className="rounded-[var(--radius-card)] border border-success/30 bg-success/5 px-3.5 py-2.5">
              <Note tone="success" icon live="polite">
                Authenticator code verified. Sensitive actions still require their own authorization.
              </Note>
            </div>
          )}
        </>
      )}

      <p className="m-0 mt-auto border-t border-line/70 pt-3 text-[12px] text-muted">
        Lost your authenticator? Contact your administrator for recovery. Factor removal stays unavailable until audited recovery is configured.
      </p>
    </Card>
  );
}

function GateTile({
  icon,
  title,
  enabled,
  detail,
}: {
  icon: LucideIcon;
  title: string;
  enabled?: boolean;
  detail: string;
}) {
  const statusText = enabled === undefined ? 'Unverified' : enabled ? 'Enabled by server policy' : 'Disabled';
  const tone = enabled === undefined ? 'warning' : enabled ? 'success' : 'neutral';
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-bg/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconChip icon={icon} tone={enabled ? 'success' : 'neutral'} />
          <span className="text-[14px] font-semibold text-text" aria-hidden="true">
            {title}
          </span>
          <span className="sr-only">{`${title}: ${statusText}`}</span>
        </div>
        <Badge tone={tone} size="small">
          {enabled === undefined ? 'Pending' : enabled ? 'Enabled' : 'Disabled'}
        </Badge>
      </div>
      <p className="m-0 text-[12.5px] leading-[1.55] text-muted">{detail}</p>
    </div>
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

      {(!workspaceSecurity || gateError) && (
        <Card variant="danger" className="px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <IconChip icon={ShieldAlert} tone="danger" />
              <div className="min-w-0">
                <p className="m-0 text-[13.5px] font-semibold text-text">
                  Workspace policy status is unavailable.
                </p>
                <p className="m-0 text-[12.5px] text-muted">
                  Execution permissions have not been verified. Restricted actions remain closed.
                </p>
              </div>
            </div>
            {workspaceSecurity && (
              <Button variant="ghost" size="small" onClick={() => setGateReload((n) => n + 1)}>
                <RefreshCw size={14} aria-hidden="true" />
                Retry workspace status
              </Button>
            )}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-4">
        <StatTile
          icon={KeyRound}
          tone={mfaStatus?.assurance === 'aal2' ? 'success' : 'warning'}
          value={mfaStatus ? mfaStatus.assurance.toUpperCase() : '–'}
          label="Session assurance"
          hint={mfaStatus ? (mfaStatus.assurance === 'aal2' ? 'Verified TOTP session' : 'Single-factor sign-in') : 'Provider pending'}
        />
        <StatTile
          icon={ShieldCheck}
          tone={mfaStatus && mfaStatus.factors.length > 0 ? 'success' : 'neutral'}
          value={mfaStatus ? mfaStatus.factors.length : '–'}
          label="Verified authenticators"
          hint="TOTP factors enrolled"
        />
        <StatTile
          icon={Lock}
          tone={currentGates ? 'accent' : 'neutral'}
          value={currentGates ? `v${currentGates.policyVersion}` : '–'}
          label="Policy version"
          hint={currentGates ? 'Active server policy' : 'Awaiting server RPC'}
        />
        <StatTile
          icon={Server}
          tone={enabledGatesCount ? 'success' : 'neutral'}
          value={enabledGatesCount !== undefined ? `${enabledGatesCount} / 4` : '–'}
          label="Release gates active"
          hint="Pilot gates fail closed"
        />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <MfaPanel key={me.id} service={accountSecurity} onStatus={setMfaStatus} />

        <Card as="section" aria-labelledby="h-access" className="h-full">
          <SectionHead
            id="h-access"
            icon={Users}
            tone="accent"
            title="Workspace access"
            badge={<Badge tone="accent">{ROLE_LABEL[workspace.role]}</Badge>}
          />
          <div className="flex flex-col gap-3">
            <InfoPanel
              title={`Your current role: ${ROLE_LABEL[workspace.role]}`}
              detail="Roles come from verified workspace membership. The server authorizes every action; access in another workspace grants no permission here."
            />
            <InfoPanel
              title="Managed credential approval"
              badge={<Badge tone="warning" size="small">Review required</Badge>}
              detail="Any edit to a request invalidates prior approval. A reviewer must approve the new revision before a managed credential can be used."
            />
          </div>
          {(workspace.role === 'owner' || workspace.role === 'admin') && (
            <div className="mt-auto border-t border-line/70 pt-3">
              <Button size="small" variant="ghost" onClick={() => go('members')}>
                Manage access and permissions
              </Button>
            </div>
          )}
        </Card>
      </div>

      <Card as="section" aria-labelledby="h-gates">
        <SectionHead
          id="h-gates"
          icon={ShieldCheck}
          tone="neutral"
          title="Release requirements"
          badge={<Badge tone="neutral" size="small">Fail-closed</Badge>}
        />
        <Note icon>
          These are outstanding release requirements, not a live deployment health check. Configuration alone does not verify enforcement.
        </Note>
        {workspaceSecurity && !gateError && !currentGates && (
          <Loading>Loading workspace policy…</Loading>
        )}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <GateTile
            icon={Server}
            title="Shared execution"
            enabled={currentGates?.sharedExecution}
            detail="Disabled until durable policy, queue rechecks, secret binding and evidence controls pass validation."
          />
          <GateTile
            icon={Lock}
            title="Production execution"
            enabled={currentGates?.productionExecution}
            detail="Disabled until independent approval, scoped production grants and fresh MFA enforcement are verified."
          />
          <GateTile
            icon={Globe}
            title="Enterprise SSO"
            enabled={currentGates?.sso}
            detail="Disabled until provider binding, recovery and offboarding pass testing. A matching email domain grants no membership."
          />
          <GateTile
            icon={Code2}
            title="Untrusted hosted scripts"
            enabled={currentGates?.untrustedScripts}
            detail="Disabled until an isolated runtime and operation broker pass independent review. Imported script checks stay blocked."
          />
        </div>
        <InfoPanel
          title={
            <span className="inline-flex items-center gap-2">
              <Database size={14} aria-hidden="true" className="text-muted" />
              Encryption and deletion evidence
            </span>
          }
          badge={<Badge tone="warning" size="small">Staging pending</Badge>}
          detail="Provider encryption, backup expiry, restore and deletion replay require staging evidence. No deletion schedule is activated by this screen."
        />
      </Card>

      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <Card as="section" aria-labelledby="h-creds" className="h-full">
          <SectionHead
            id="h-creds"
            icon={Lock}
            tone="accent"
            title="Credentials and destinations"
            badge={<Badge tone="neutral" size="small">Protected</Badge>}
          />
          <div className="flex flex-col gap-3">
            <InfoPanel
              title="Secrets (metadata only)"
              badge={<Badge tone="accent" size="small">No reveal</Badge>}
              detail="Shows environment, name, status, rotation and usage only. No reveal or copy-value control exists in the browser; changes require fresh action-bound MFA."
            />
            <InfoPanel
              title="Environments and runners"
              badge={<Badge tone="accent" size="small">HTTPS only</Badge>}
              detail="Cloud mode allows only approved public HTTPS targets with pinned DNS and no redirects. Private targets use a paired local runner with single-use tickets."
            />
          </div>
        </Card>

        <Card as="section" aria-labelledby="h-lifecycle" className="h-full">
          <SectionHead
            id="h-lifecycle"
            icon={ScrollText}
            tone="neutral"
            title="Audit, findings and data lifecycle"
            badge={<Badge tone="neutral" size="small">Draft policy</Badge>}
          />
          <div className="flex flex-col gap-3">
            <InfoPanel
              title="Security audit and secret findings"
              badge={<Badge tone="success" size="small">Append-only</Badge>}
              detail="Logs actor, action, opaque ID, outcome, reason code and request ID without raw URLs, headers, bodies or secrets. Scan findings store location and class only."
            />
            <InfoPanel
              title="Proposed retention schedule"
              badge={<Badge tone="neutral" size="small" mono>30d / 7d / 90d</Badge>}
              detail="30 days sanitized run metadata, 7 days approved sanitized artifacts, 90 days audit events. Raw body retention is off by default; backups cannot promise instant deletion."
            />
          </div>
        </Card>
      </div>
    </>
  );
}
