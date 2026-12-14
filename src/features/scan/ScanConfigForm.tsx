import { Button, ThemedSelect } from '@bhramastra/ui';
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, RefreshCw, ScanLine, Settings2, ShieldAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { CopyTextButton } from '../export/CopyTextButton';
import {
  type ActiveTabInfo,
  type CompanionHealth,
  type CompanionSettings,
  type DeepPageBudget,
  type DomainProfileId,
  type QuickPreset,
  type ScanDiagnostics,
  type ScanMode,
} from '../../scan/contracts';
import {
  findQuickEligibleFixtureRule,
  getTargetProfile,
  isApprovedOrigin,
  listDomainProfiles,
  listTargetProfiles,
} from '../../scan/profiles';
import { DeepScanAccess } from './DeepScanAccess';

const DIAGNOSTIC_OPTIONS: Array<{
  key: keyof ScanDiagnostics;
  label: string;
  description: string;
}> = [
  { key: 'performance', label: 'Performance budgets', description: 'Page size, event listeners, unused JavaScript and CSS.' },
  { key: 'browserIssues', label: 'Browser-reported issues', description: 'Problems Chrome flags: CSP, mixed content, cookies, CORS.' },
  { key: 'network', label: 'Network and security headers', description: 'Missing security headers; heavy, uncompressed or slow responses.' },
  { key: 'accessibility', label: 'Accessibility', description: 'Control names, image alt text, headings and landmarks.' },
];

interface ScanConfigFormProps {
  mode: ScanMode;
  domainProfileId: DomainProfileId;
  targetProfileId: string;
  quickPreset: QuickPreset;
  checkFixtureControl: boolean;
  deepTargetUrl: string;
  deepMaxPages: DeepPageBudget;
  diagnostics: ScanDiagnostics;
  resilienceEnabled: boolean;
  throttlingEnabled: boolean;
  offlineEnabled: boolean;
  activeTabInfo: ActiveTabInfo | null;
  companionHealth: CompanionHealth | null;
  companionSettings: CompanionSettings;
  disabled: boolean;
  onModeChange: (mode: ScanMode) => void;
  onDomainChange: (domainId: DomainProfileId) => void;
  onTargetChange: (targetId: string) => void;
  onQuickPresetChange: (preset: QuickPreset) => void;
  onCheckFixtureControlChange: (checked: boolean) => void;
  onDeepTargetUrlChange: (url: string) => void;
  onDeepMaxPagesChange: (pages: DeepPageBudget) => void;
  onDiagnosticChange: (key: keyof ScanDiagnostics, enabled: boolean) => void;
  onResilienceChange: (enabled: boolean) => void;
  onThrottlingChange: (enabled: boolean) => void;
  onOfflineChange: (enabled: boolean) => void;
  onRefreshActiveTab: () => void | Promise<void>;
  onSyncDeepUrlToActiveTab: () => void | Promise<void>;
  onSaveCompanionSettings: (settings: CompanionSettings) => Promise<void>;
  onStartScan: () => void;
}

export function ScanConfigForm({
  mode,
  domainProfileId,
  targetProfileId,
  quickPreset,
  checkFixtureControl,
  deepTargetUrl,
  deepMaxPages,
  diagnostics,
  resilienceEnabled,
  throttlingEnabled,
  offlineEnabled,
  activeTabInfo,
  companionHealth,
  companionSettings,
  disabled,
  onModeChange,
  onDomainChange,
  onTargetChange,
  onQuickPresetChange,
  onCheckFixtureControlChange,
  onDeepTargetUrlChange,
  onDeepMaxPagesChange,
  onDiagnosticChange,
  onResilienceChange,
  onThrottlingChange,
  onOfflineChange,
  onRefreshActiveTab,
  onSyncDeepUrlToActiveTab,
  onSaveCompanionSettings,
  onStartScan,
}: ScanConfigFormProps) {
  const [showCompanionSettings, setShowCompanionSettings] = useState(false);
  const [draftUrl, setDraftUrl] = useState(companionSettings.baseUrl);
  const [draftToken, setDraftToken] = useState(companionSettings.pairingToken);
  const [advancedOpenState, setAdvancedOpen] = useState<boolean | null>(null);
  const [tabSync, setTabSync] = useState<{
    status: 'idle' | 'busy' | 'done';
    action?: 'refresh' | 'sync';
  }>({ status: 'idle' });
  const [urlTouched, setUrlTouched] = useState(false);
  const syncTimer = useRef<number | undefined>(undefined);

  const runTabSync = async (action: 'refresh' | 'sync') => {
    window.clearTimeout(syncTimer.current);
    setTabSync({ status: 'busy', action });
    try {
      await (action === 'refresh' ? onRefreshActiveTab() : onSyncDeepUrlToActiveTab());
    } finally {
      setTabSync({ status: 'done', action });
      syncTimer.current = window.setTimeout(() => setTabSync({ status: 'idle' }), 3500);
    }
  };

  const domains = listDomainProfiles();
  const targets = listTargetProfiles();
  const selectedTarget = getTargetProfile(targetProfileId);

  const deepSeedOrigin = (() => {
    try {
      const u = new URL(deepTargetUrl.trim());
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
    } catch {
      return null;
    }
  })();

  const deepUrlTrimmed = deepTargetUrl.trim();
  const deepUrlError = !deepUrlTrimmed
    ? 'Enter the website address to scan, or tap "Use active tab".'
    : deepSeedOrigin
      ? null
      : 'Enter a full address starting with http:// or https://';
  const showDeepUrlError = Boolean(deepUrlError) && (urlTouched || Boolean(deepUrlTrimmed));

  const companionUrlError = (() => {
    const v = draftUrl.trim();
    if (!v) return 'Companion URL is required.';
    try {
      const u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Use an http:// or https:// address.';
      return null;
    } catch {
      return 'Enter a valid URL, e.g. http://127.0.0.1:55425';
    }
  })();

  const effectiveOrigin = mode === 'quick' ? activeTabInfo?.origin ?? null : deepSeedOrigin;

  const targetMismatch = Boolean(
    selectedTarget &&
      effectiveOrigin &&
      !isApprovedOrigin(effectiveOrigin, selectedTarget)
  );

  const activeOriginMatchesTarget = Boolean(
    activeTabInfo?.supported &&
      activeTabInfo.origin &&
      selectedTarget &&
      isApprovedOrigin(activeTabInfo.origin, selectedTarget)
  );

  const advancedOpen = advancedOpenState ?? targetMismatch;

  // With no explicit target, link checks use a read-only profile for the open tab's own origin.
  const linkChecksAvailable = Boolean(activeTabInfo?.supported) && (selectedTarget ? activeOriginMatchesTarget : true);
  const linkChecksBlocked = mode === 'quick' && quickPreset === 'page_plus_links' && !linkChecksAvailable;
  const quickTabBlocked = mode === 'quick' && activeTabInfo !== null && !activeTabInfo.supported;
  const startBlockReason: string | null =
    mode === 'deep' && deepUrlError
      ? deepUrlError
      : quickTabBlocked
        ? 'Open an http or https page in the active tab to scan it.'
        : linkChecksBlocked
          ? 'Link checks need an approved target that matches this page. Choose "Seed origin (read-only)" under Advanced options, or switch to "Current page only".'
          : targetMismatch && selectedTarget
            ? `${selectedTarget.label} only permits ${selectedTarget.allowedOrigins[0]}. Switch to read-only under Advanced options.`
            : null;

  const fixtureRule =
    mode === 'quick' &&
    activeOriginMatchesTarget &&
    activeTabInfo?.pathname &&
    selectedTarget
      ? findQuickEligibleFixtureRule(activeTabInfo.pathname, selectedTarget)
      : null;

  return (
    <section
      aria-label="Scan configuration"
      className="surface flex flex-col gap-4 p-4"
    >
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1.5 text-[12.5px] font-medium text-muted">
          What do you want to scan?
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={disabled}
            data-testid="scan-mode-quick"
            aria-pressed={mode === 'quick'}
            onClick={() => onModeChange('quick')}
            className={`theme-surface flex min-h-[56px] flex-col items-start justify-center rounded-[var(--radius-btn)] border px-3 py-2 text-left transition-all duration-200 ${
              mode === 'quick'
                ? 'border-accent bg-accent/15 text-text'
                : 'border-line bg-bg text-muted hover:text-text'
            }`}
          >
            <span className="text-[13px] font-semibold">This page</span>
            <span className="text-[11px] opacity-80">Quick audit of your open tab</span>
          </button>

          <button
            type="button"
            disabled={disabled}
            data-testid="scan-mode-deep"
            aria-pressed={mode === 'deep'}
            onClick={() => onModeChange('deep')}
            className={`theme-surface flex min-h-[56px] flex-col items-start justify-center rounded-[var(--radius-btn)] border px-3 py-2 text-left transition-all duration-200 ${
              mode === 'deep'
                ? 'border-accent bg-accent/15 text-text'
                : 'border-line bg-bg text-muted hover:text-text'
            }`}
          >
            <span className="text-[13px] font-semibold">Whole site</span>
            <span className="text-[11px] opacity-80">Deep scan, follows links</span>
          </button>
        </div>
      </fieldset>

      {mode === 'quick' ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-muted">
              Page to scan
            </span>
            <button
              type="button"
              disabled={disabled || tabSync.status === 'busy'}
              data-testid="refresh-active-tab-btn"
              aria-busy={tabSync.status === 'busy' && tabSync.action === 'refresh'}
              onClick={() => void runTabSync('refresh')}
              className="theme-surface inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-medium text-muted hover:border-accent hover:text-text disabled:cursor-not-allowed disabled:opacity-60"
            >
              {tabSync.status === 'busy' && tabSync.action === 'refresh' ? (
                <Loader2 size={12} aria-hidden="true" className="animate-spin" />
              ) : (
                <RefreshCw size={12} aria-hidden="true" />
              )}
              <span>{tabSync.status === 'busy' && tabSync.action === 'refresh' ? 'Checking…' : 'Refresh'}</span>
            </button>
          </div>
          <div
            data-testid="quick-active-tab-url"
            className={`rounded-[var(--radius-btn)] border px-3 py-2 font-mono text-[12px] break-all ${
              activeTabInfo?.supported
                ? 'border-line bg-bg text-text'
                : 'border-warning/40 bg-warning/10 text-warning'
            }`}
          >
            {activeTabInfo?.supported
              ? activeTabInfo.sanitizedUrl
              : activeTabInfo?.reason ?? 'Inspecting active tab…'}
          </div>
          <TabSyncNotice
            show={tabSync.status === 'done' && tabSync.action === 'refresh'}
            ok={Boolean(activeTabInfo?.supported)}
            okText="Up to date with your active tab."
            failText="This tab can’t be scanned. Open an http or https page, then refresh."
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="scan-target-url"
              className="min-w-0 text-[12.5px] font-medium text-muted"
            >
              Website address to start from
            </label>
            <button
              type="button"
              disabled={disabled || tabSync.status === 'busy'}
              data-testid="sync-deep-url-btn"
              aria-busy={tabSync.status === 'busy' && tabSync.action === 'sync'}
              title="Fill the address with the page open in your active browser tab"
              onClick={() => void runTabSync('sync')}
              className="theme-surface inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-medium text-muted hover:border-accent hover:text-text disabled:cursor-not-allowed disabled:opacity-60"
            >
              {tabSync.status === 'busy' && tabSync.action === 'sync' ? (
                <Loader2 size={12} aria-hidden="true" className="animate-spin" />
              ) : tabSync.status === 'done' && tabSync.action === 'sync' && activeTabInfo?.supported ? (
                <CheckCircle2 size={12} aria-hidden="true" className="text-success" />
              ) : (
                <RefreshCw size={12} aria-hidden="true" />
              )}
              <span>{tabSync.status === 'busy' && tabSync.action === 'sync' ? 'Checking…' : 'Use active tab'}</span>
            </button>
          </div>
          <input
            id="scan-target-url"
            type="url"
            disabled={disabled}
            data-testid="scan-target-url-input"
            value={deepTargetUrl}
            onChange={(e) => onDeepTargetUrlChange(e.target.value)}
            onBlur={() => setUrlTouched(true)}
            aria-invalid={showDeepUrlError}
            aria-describedby="scan-target-url-help"
            placeholder="http://127.0.0.1:4174/"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className={`theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 font-mono text-[12.5px] text-text placeholder:text-muted/70 focus:border-accent ${
              showDeepUrlError ? 'border-danger/70' : ''
            }`}
          />
          <p
            id="scan-target-url-help"
            data-testid="scan-target-url-help"
            role={showDeepUrlError ? 'alert' : undefined}
            className={`flex items-start gap-1.5 text-[11.5px] ${showDeepUrlError ? 'text-danger' : 'text-muted'}`}
          >
            {showDeepUrlError && <AlertCircle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />}
            <span>
              {showDeepUrlError
                ? deepUrlError
                : 'The scan starts here and follows links on the same site.'}
            </span>
          </p>
          <TabSyncNotice
            show={tabSync.status === 'done' && tabSync.action === 'sync'}
            ok={Boolean(activeTabInfo?.supported)}
            okText="Address filled from your active tab."
            failText="Active tab can’t be scanned. Open an http or https page, then try again."
          />
        </div>
      )}

      {mode === 'deep' && <DeepScanAccess targetUrl={deepTargetUrl} disabled={disabled} />}

      <div className="flex flex-col gap-3">
        <button
          type="button"
          data-testid="scan-advanced-toggle"
          aria-expanded={advancedOpen}
          aria-controls="scan-advanced-panel"
          onClick={() => setAdvancedOpen(!advancedOpen)}
          className="btn-ghost flex min-h-[40px] items-center justify-between rounded-[var(--radius-btn)] px-1 text-[12.5px] font-semibold text-accent-text"
        >
          <span>Advanced options <span className="font-normal text-muted">· site type, approved target</span></span>
          <ChevronDown size={15} aria-hidden="true" className={`transition-transform duration-200 ${advancedOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {/* z-10 keeps the open approved-target list above the page-limit select that follows this panel. */}
      {advancedOpen && (
      <div id="scan-advanced-panel" className="animate-fade-up relative z-10 grid grid-cols-1 gap-3 rounded-[var(--radius-btn)] border border-line bg-bg p-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="scan-domain-select"
            className="text-[12.5px] font-medium text-muted"
          >
            Type of site
          </label>
          <ThemedSelect
            id="scan-domain-select"
            testId="scan-domain-select"
            disabled={disabled}
            value={domainProfileId}
            onChange={(v) => onDomainChange(v as DomainProfileId)}
            options={domains.map((d) => ({ value: d.id, label: d.label }))}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="scan-target-profile-select"
            className="text-[12.5px] font-medium text-muted"
          >
            Approved target {mode === 'quick' ? '(optional for current page)' : ''}
          </label>
          <ThemedSelect
            id="scan-target-profile-select"
            testId="scan-target-profile-select"
            disabled={disabled}
            value={targetProfileId}
            onChange={onTargetChange}
            options={[
              {
                value: '',
                label:
                  mode === 'quick'
                    ? 'Seed origin (read-only, no fixture actions)'
                    : 'Seed origin (read-only, no fixture actions)',
              },
              ...targets.map((t) => ({ value: t.id, label: t.label })),
            ]}
          />
          {targetMismatch && selectedTarget && (
            <div
              data-testid="target-mismatch-hint"
              className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11.5px] text-warning"
            >
              <span className="min-w-0">
                {selectedTarget.label} only permits {selectedTarget.allowedOrigins[0]}.
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onTargetChange('')}
                className="shrink-0 rounded-[var(--radius-btn)] border border-warning/40 bg-bg px-2 py-1 text-[11px] font-semibold text-text hover:border-accent"
              >
                Use read-only
              </button>
            </div>
          )}
        </div>
      </div>
      )}

      {mode === 'quick' ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="quick-preset-select"
              className="text-[12.5px] font-medium text-muted"
            >
              Quick scope
            </label>
            <ThemedSelect
              id="quick-preset-select"
              testId="quick-preset-select"
              disabled={disabled}
              value={quickPreset}
              onChange={(v) => onQuickPresetChange(v as QuickPreset)}
              options={[
                {
                  value: 'current_page',
                  label: 'Current page only',
                  description: 'Checks just the page you have open.',
                },
                {
                  value: 'page_plus_links',
                  label: 'Page + up to 4 link checks',
                  description: 'Also probes a few links found on the page.',
                  disabled: !linkChecksAvailable,
                  disabledReason: selectedTarget
                    ? `${selectedTarget.label} does not match this page. Switch the approved target to "Seed origin" under Advanced options.`
                    : 'Open an http or https page to check its links.',
                },
              ]}
            />
            {linkChecksBlocked && (
              <p data-testid="quick-links-hint" className="flex items-start gap-1.5 text-[11.5px] text-warning">
                <AlertCircle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  {selectedTarget
                    ? 'The selected target does not match this page. Choose "Seed origin (read-only)" under Advanced options.'
                    : 'Open an http or https page to check its links.'}
                </span>
              </p>
            )}
          </div>

          {fixtureRule && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px] text-text">
              <input
                type="checkbox"
                disabled={disabled}
                data-testid="quick-fixture-checkbox"
                checked={checkFixtureControl}
                onChange={(e) => onCheckFixtureControlChange(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span className="min-w-0 flex-1">
                Check fixture control ({fixtureRule.label})
              </span>
            </label>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="deep-page-limit-select"
              className="text-[12.5px] font-medium text-muted"
            >
              Page limit (includes seed)
            </label>
            <ThemedSelect
              id="deep-page-limit-select"
              testId="deep-page-limit-select"
              disabled={disabled}
              value={String(deepMaxPages)}
              onChange={(v) => onDeepMaxPagesChange(Number(v) === 15 ? 15 : 5)}
              options={[
                { value: '5', label: '5 pages', description: 'Faster, good for a quick look.' },
                { value: '15', label: '15 pages', description: 'Slower, covers more of the site.' },
              ]}
            />
          </div>

          <fieldset
            data-testid="scan-diagnostics"
            disabled={disabled}
            className="m-0 flex min-w-0 flex-col gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2"
          >
            <legend className="px-1 text-[12.5px] font-medium text-muted">Browser diagnostics</legend>
            {DIAGNOSTIC_OPTIONS.map((option) => (
              <label
                key={option.key}
                className="flex min-h-[36px] cursor-pointer items-start gap-2.5 py-1 text-[12.5px] text-text"
              >
                <input
                  type="checkbox"
                  data-testid={`scan-diagnostic-${option.key}`}
                  checked={diagnostics[option.key]}
                  onChange={(e) => onDiagnosticChange(option.key, e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="min-w-0 flex-1">
                  {option.label}
                  <span className="block text-[11.5px] text-muted">{option.description}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <label
            data-testid="scan-resilience"
            className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px] text-text"
          >
            <input
              type="checkbox"
              disabled={disabled}
              data-testid="scan-resilience-checkbox"
              checked={resilienceEnabled}
              onChange={(e) => onResilienceChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 flex-1">
              Simulate API failures <span className="font-normal text-muted">(experimental)</span>
              <span className="block text-[11.5px] text-muted">
                Reloads pages while one of their API calls fails, to see whether the page copes. Adds up to
                about 30 seconds. Works in the in-browser scan and through the local companion.
              </span>
            </span>
          </label>

          <label
            data-testid="scan-throttling"
            className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px] text-text"
          >
            <input
              type="checkbox"
              disabled={disabled}
              data-testid="scan-throttling-checkbox"
              checked={throttlingEnabled}
              onChange={(e) => onThrottlingChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 flex-1">
              Test on a slow connection <span className="font-normal text-muted">(experimental)</span>
              <span className="block text-[11.5px] text-muted">
                Reloads up to 5 pages on a slow 4G connection with a slower CPU and compares them with a normal
                load. Adds up to about 30 seconds. Works in the in-browser scan and through the local companion.
              </span>
            </span>
          </label>

          <label
            data-testid="scan-offline"
            className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px] text-text"
          >
            <input
              type="checkbox"
              disabled={disabled}
              data-testid="scan-offline-checkbox"
              checked={offlineEnabled}
              onChange={(e) => onOfflineChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 flex-1">
              Test losing the connection <span className="font-normal text-muted">(experimental)</span>
              <span className="block text-[11.5px] text-muted">
                Cuts the connection a few seconds after up to 5 pages have loaded and checks that they stay usable.
                Adds up to about 30 seconds. Works in the in-browser scan and through the local companion.
              </span>
            </span>
          </label>

          <div className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {companionHealth?.ok ? (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={14} className="shrink-0 text-warning" aria-hidden="true" />
                )}
                <span
                  data-testid="companion-status-text"
                  className="text-muted [overflow-wrap:anywhere]"
                >
                  {companionHealth?.ok
                    ? companionHealth.baseUrl === 'browser-native'
                      ? 'Deep Scan ready (Browser-native)'
                      : `Playwright companion ready${companionHealth.baseUrl ? ` (${companionHealth.baseUrl})` : ''}`
                    : companionHealth?.error ?? 'Deep Scan ready (Browser-native)'}
                </span>
              </div>

              <button
                type="button"
                aria-expanded={showCompanionSettings}
                aria-controls="companion-settings-panel"
                data-testid="companion-settings-toggle"
                onClick={() => setShowCompanionSettings((v) => !v)}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[var(--radius-btn)] px-2 text-[11.5px] font-medium text-accent-text hover:bg-card"
              >
                <Settings2 size={13} aria-hidden="true" />
                <span>Settings</span>
              </button>
            </div>

            {!companionHealth?.ok && companionHealth?.installCommand && (
              <div
                data-testid="companion-install-hint"
                className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-2.5 py-1.5 text-[11px]"
              >
                <code className="min-w-0 break-all font-mono text-text">
                  {companionHealth.installCommand}
                </code>
                <CopyTextButton
                  text={companionHealth.installCommand}
                  label="Copy install command"
                  testId="copy-companion-install-cmd"
                />
              </div>
            )}
          </div>

          {showCompanionSettings && (
            <div
              id="companion-settings-panel"
              className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-bg p-3"
            >
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="companion-url-input"
                  className="text-[11.5px] font-medium text-muted"
                >
                  Loopback companion URL
                </label>
                <input
                  id="companion-url-input"
                  type="url"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  aria-invalid={Boolean(companionUrlError)}
                  aria-describedby="companion-url-error"
                  className="min-h-[38px] w-full rounded-[var(--radius-btn)] border border-line bg-card px-2.5 font-mono text-[12px] text-text"
                />
                {companionUrlError && (
                  <p id="companion-url-error" role="alert" className="text-[11px] text-danger">
                    {companionUrlError}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="companion-token-input"
                  className="text-[11.5px] font-medium text-muted"
                >
                  Pairing token
                </label>
                <input
                  id="companion-token-input"
                  type="password"
                  autoComplete="off"
                  value={draftToken}
                  onChange={(e) => setDraftToken(e.target.value)}
                  className="min-h-[38px] w-full rounded-[var(--radius-btn)] border border-line bg-card px-2.5 font-mono text-[12px] text-text"
                />
              </div>
              <button
                type="button"
                data-testid="save-companion-settings-btn"
                disabled={Boolean(companionUrlError)}
                onClick={() =>
                  void onSaveCompanionSettings({
                    baseUrl: draftUrl,
                    pairingToken: draftToken,
                  })
                }
                className="min-h-[38px] rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[12px] font-semibold text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                Save &amp; check companion
              </button>
            </div>
          )}
        </div>
      )}

      {startBlockReason && !disabled && (
        <p
          id="start-scan-hint"
          data-testid="start-scan-hint"
          className="flex items-start gap-1.5 text-[11.5px] text-warning"
        >
          <AlertCircle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{startBlockReason}</span>
        </p>
      )}

      <Button
        variant="primary"
        size="large"
        block
        className="disabled:cursor-not-allowed disabled:opacity-45"
        disabled={disabled || startBlockReason !== null}
        aria-describedby={startBlockReason ? 'start-scan-hint' : undefined}
        data-testid="start-scan-btn"
        onClick={onStartScan}
      >
        <ScanLine size={16} aria-hidden="true" />
        {mode === 'quick' ? 'Scan this page' : 'Start site scan'}
      </Button>
    </section>
  );
}

function TabSyncNotice({
  show,
  ok,
  okText,
  failText,
}: {
  show: boolean;
  ok: boolean;
  okText: string;
  failText: string;
}) {
  return (
    <div role="status" aria-live="polite" data-testid="tab-sync-notice" className="min-h-0">
      {show && (
        <p
          className={`flex items-start gap-1.5 text-[11.5px] ${ok ? 'text-success' : 'text-warning'}`}
        >
          {ok ? (
            <CheckCircle2 size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          ) : (
            <AlertCircle size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          )}
          <span>{ok ? okText : failText}</span>
        </p>
      )}
    </div>
  );
}
