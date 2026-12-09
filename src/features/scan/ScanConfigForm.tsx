import { ChevronDown, RefreshCw, ScanLine, Settings2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { CopyTextButton } from '../export/CopyTextButton';
import {
  type ActiveTabInfo,
  type CompanionHealth,
  type CompanionSettings,
  type DeepPageBudget,
  type DomainProfileId,
  type QuickPreset,
  type ScanMode,
} from '../../scan/contracts';
import {
  findQuickEligibleFixtureRule,
  getTargetProfile,
  isApprovedOrigin,
  listDomainProfiles,
  listTargetProfiles,
} from '../../scan/profiles';

interface ScanConfigFormProps {
  mode: ScanMode;
  domainProfileId: DomainProfileId;
  targetProfileId: string;
  quickPreset: QuickPreset;
  checkFixtureControl: boolean;
  deepTargetUrl: string;
  deepMaxPages: DeepPageBudget;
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
  onRefreshActiveTab: () => void;
  onSyncDeepUrlToActiveTab: () => void;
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
  onRefreshActiveTab,
  onSyncDeepUrlToActiveTab,
  onSaveCompanionSettings,
  onStartScan,
}: ScanConfigFormProps) {
  const [showCompanionSettings, setShowCompanionSettings] = useState(false);
  const [draftUrl, setDraftUrl] = useState(companionSettings.baseUrl);
  const [draftToken, setDraftToken] = useState(companionSettings.pairingToken);
  const [advancedOpenState, setAdvancedOpen] = useState<boolean | null>(null);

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
              disabled={disabled}
              data-testid="refresh-active-tab-btn"
              onClick={onRefreshActiveTab}
              className="theme-surface inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[11.5px] font-medium text-muted hover:border-accent hover:text-text"
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>Refresh</span>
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
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="scan-target-url"
              className="text-[12.5px] font-medium text-muted"
            >
              Website address to start from
            </label>
            <button
              type="button"
              disabled={disabled}
              data-testid="sync-deep-url-btn"
              onClick={onSyncDeepUrlToActiveTab}
              className="theme-surface inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[11.5px] font-medium text-muted hover:border-accent hover:text-text"
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>Use active tab</span>
            </button>
          </div>
          <input
            id="scan-target-url"
            type="url"
            disabled={disabled}
            data-testid="scan-target-url-input"
            value={deepTargetUrl}
            onChange={(e) => onDeepTargetUrlChange(e.target.value)}
            placeholder="http://127.0.0.1:4174/"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 font-mono text-[12.5px] text-text placeholder:text-muted/70 focus:border-accent"
          />
        </div>
      )}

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

      {advancedOpen && (
      <div id="scan-advanced-panel" className="animate-fade-up grid grid-cols-1 gap-3 rounded-[var(--radius-btn)] border border-line bg-bg p-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="scan-domain-select"
            className="text-[12.5px] font-medium text-muted"
          >
            Type of site
          </label>
          <select
            id="scan-domain-select"
            disabled={disabled}
            data-testid="scan-domain-select"
            value={domainProfileId}
            onChange={(e) => onDomainChange(e.target.value as DomainProfileId)}
            className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] font-medium text-text"
          >
            {domains.map((domain) => (
              <option key={domain.id} value={domain.id}>
                {domain.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="scan-target-profile-select"
            className="text-[12.5px] font-medium text-muted"
          >
            Approved target {mode === 'quick' ? '(optional for current page)' : ''}
          </label>
          <select
            id="scan-target-profile-select"
            disabled={disabled}
            data-testid="scan-target-profile-select"
            value={targetProfileId}
            onChange={(e) => onTargetChange(e.target.value)}
            className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] font-medium text-text"
          >
            <option value="">
              {mode === 'quick'
                ? 'Active tab only (passive domain checks)'
                : 'Seed origin (read-only, no fixture actions)'}
            </option>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.label}
              </option>
            ))}
          </select>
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
            <select
              id="quick-preset-select"
              disabled={disabled}
              data-testid="quick-preset-select"
              value={quickPreset}
              onChange={(e) => onQuickPresetChange(e.target.value as QuickPreset)}
              className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] font-medium text-text"
            >
              <option value="current_page">Current page only</option>
              <option
                value="page_plus_links"
                disabled={!activeOriginMatchesTarget}
              >
                Page + up to 4 link checks
              </option>
            </select>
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
            <select
              id="deep-page-limit-select"
              disabled={disabled}
              data-testid="deep-page-limit-select"
              value={String(deepMaxPages)}
              onChange={(e) =>
                onDeepMaxPagesChange(Number(e.target.value) === 15 ? 15 : 5)
              }
              className="theme-surface min-h-[44px] w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] font-medium text-text"
            >
              <option value="5">5 pages</option>
              <option value="15">15 pages</option>
            </select>
          </div>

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
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-[var(--radius-btn)] px-2 text-[11.5px] font-medium text-accent-text hover:bg-card"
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
                  className="min-h-[38px] w-full rounded-[var(--radius-btn)] border border-line bg-card px-2.5 font-mono text-[12px] text-text"
                />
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
                onClick={() =>
                  void onSaveCompanionSettings({
                    baseUrl: draftUrl,
                    pairingToken: draftToken,
                  })
                }
                className="min-h-[38px] rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[12px] font-semibold text-text hover:border-accent"
              >
                Save &amp; check companion
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        disabled={disabled}
        data-testid="start-scan-btn"
        onClick={onStartScan}
        className="btn-primary inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] px-4 text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-45"
      >
        <ScanLine size={16} aria-hidden="true" />
        {mode === 'quick' ? 'Scan this page' : 'Start site scan'}
      </button>
    </section>
  );
}
