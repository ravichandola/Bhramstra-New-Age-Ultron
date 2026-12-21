import { Button } from '@bhramastra/ui';
import { Check, Copy, Plus, Share2, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { EnvironmentSaveInput, EnvironmentSaveOutcome, EnvironmentSummary, OpenedEnvironment } from '../../domain/environments';
import { SharedEnvironmentsSection } from './SharedEnvironmentsSection';
import { nextProfileRowId, type VariableProfile } from './variableProfiles';
import type { RequestRow } from './RequestRows';

export interface SharedEnvironmentsModalProps {
  list: EnvironmentSummary[];
  activeId: string | null;
  canManageHosts: boolean;
  canManageAuthProfiles?: boolean;
  loading: boolean;
  onSelect: (id: string | null) => void;
  onLoad: (id: string) => Promise<OpenedEnvironment>;
  onSave: (input: EnvironmentSaveInput) => Promise<EnvironmentSaveOutcome>;
  onDelete: (id: string) => Promise<void>;
  onShareProfile: (profile: VariableProfile) => Promise<boolean>;
}

/**
 * Obsidian modal for managing local Variable Profiles and shared workspace Environments.
 */
export function ProfilesManagerModal({
  open,
  profiles,
  activeId,
  onClose,
  onSelect,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  onChangeVariables,
  shared,
}: {
  open: boolean;
  profiles: VariableProfile[];
  activeId: string | null;
  onClose: () => void;
  onSelect: (id: string | null) => void;
  onCreate: (name: string) => VariableProfile;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => VariableProfile | null;
  onDelete: (id: string) => void;
  onChangeVariables: (id: string, variables: RequestRow[]) => void;
  shared?: SharedEnvironmentsModalProps;
}) {
  const titleId = useId();
  const nameErrorId = useId();
  const confirmTitleId = useId();
  const confirmDescId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const newProfileBtnRef = useRef<HTMLButtonElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const confirmPressedOutsideRef = useRef(false);
  const focusNewProfileRef = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(activeId ?? profiles[0]?.id ?? null);
  const [nameDraft, setNameDraft] = useState<string>('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [section, setSection] = useState<'local' | 'shared'>('local');

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null;
  const pendingDelete = confirmDeleteId ? profiles.find((p) => p.id === confirmDeleteId) ?? null : null;
  const selectedNameRef = useRef(selected?.name ?? '');
  selectedNameRef.current = selected?.name ?? '';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setSelectedId((cur) => (cur && profiles.some((p) => p.id === cur) ? cur : activeId ?? profiles[0]?.id ?? null));
      setNameError(null);
      setConfirmDeleteId(null);
      if (!dialog.open) dialog.showModal();
    } else {
      setConfirmDeleteId(null);
      if (dialog.open) dialog.close();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setNameDraft(selectedNameRef.current);
    setNameError(null);
  }, [selected?.id, open]);

  useEffect(() => {
    const nextName = selected?.name;
    if (!nextName?.trim()) return;
    setNameError((err) => {
      if (!err) setNameDraft(nextName);
      return err;
    });
  }, [selected?.name]);

  useEffect(() => {
    const confirmDialog = confirmDialogRef.current;
    if (!confirmDialog) return;
    if (pendingDelete) {
      if (!confirmDialog.open) confirmDialog.showModal();
      // React 18 does not emit HTML autofocus, and Button does not forward refs; focus the first button (Cancel) explicitly.
      confirmDialog.querySelector('button')?.focus();
    } else if (confirmDialog.open) {
      confirmDialog.close();
    }
  }, [pendingDelete]);

  useEffect(() => {
    if (focusNewProfileRef.current && profiles.length === 0) {
      focusNewProfileRef.current = false;
      newProfileBtnRef.current?.focus();
    }
  }, [profiles.length]);

  useEffect(() => {
    if (confirmDeleteId && !pendingDelete) setConfirmDeleteId(null);
  }, [confirmDeleteId, pendingDelete]);

  const isOutside = (dialog: HTMLDialogElement | null, event: React.PointerEvent<HTMLDialogElement>) => {
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };

  const addVariable = (profile: VariableProfile) => {
    onChangeVariables(profile.id, [
      ...profile.variables,
      { id: nextProfileRowId(profile), key: '', value: '', enabled: true },
    ]);
  };

  const updateRow = (profile: VariableProfile, rowId: number, patch: Partial<RequestRow>) => {
    onChangeVariables(
      profile.id,
      profile.variables.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
    );
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={(event) => {
        event.currentTarget.returnValue = '';
        onClose();
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isOutside(dialogRef.current, event);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isOutside(dialogRef.current, event)) event.currentTarget.close();
      }}
      className="wb-glass-bar m-auto w-[min(94vw,52rem)] overflow-hidden rounded-2xl border border-wb-line-strong bg-wb-panel p-0 text-wb-text backdrop:bg-scrim backdrop:backdrop-blur-xs"
    >
      {/* Modal Header */}
      <div className="flex items-center justify-between gap-3 border-b border-wb-line px-5 py-3.5">
        <div>
          <h1 id={titleId} className="m-0 text-[15px] font-semibold text-wb-text">
            {shared ? 'Environments & Profiles' : 'Profiles'}
          </h1>
          <p className="m-0 mt-0.5 text-[11.5px] text-wb-dim">
            {shared
              ? 'Manage shared workspace environments with allowed hosts, or local profiles kept on this computer.'
              : 'Reusable variable sets shared across requests in this browser. Switch profiles without modifying saved requests.'}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close profiles"
          onClick={onClose}
          className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {shared && (
        <div className="flex items-center gap-1 border-b border-wb-line bg-wb-panel/70 px-5 py-2">
          <button
            type="button"
            aria-pressed={section === 'shared'}
            onClick={() => setSection('shared')}
            className="rounded-lg border-0 bg-transparent px-3 py-1 text-[12px] font-medium text-wb-muted transition hover:text-wb-text aria-[pressed=true]:bg-wb-elevated aria-[pressed=true]:text-wb-text"
          >
            Shared ({shared.list.length})
          </button>
          <button
            type="button"
            aria-pressed={section === 'local'}
            onClick={() => setSection('local')}
            className="rounded-lg border-0 bg-transparent px-3 py-1 text-[12px] font-medium text-wb-muted transition hover:text-wb-text aria-[pressed=true]:bg-wb-elevated aria-[pressed=true]:text-wb-text"
          >
            On this computer ({profiles.length})
          </button>
        </div>
      )}

      {shared && section === 'shared' ? (
        <div className="wb-scroll max-h-[68vh] overflow-y-auto">
          <SharedEnvironmentsSection
            list={shared.list}
            activeId={shared.activeId}
            canManageHosts={shared.canManageHosts}
            canManageAuthProfiles={shared.canManageAuthProfiles}
            loading={shared.loading}
            onSelect={shared.onSelect}
            onLoad={shared.onLoad}
            onSave={shared.onSave}
            onDelete={shared.onDelete}
          />
        </div>
      ) : (
      /* Body: Left profile list + Right variable editor */
      <div className="grid min-h-[360px] max-h-[68vh] grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)]">
        {/* Left Profile List */}
        <div className="flex flex-col border-b border-wb-line bg-wb-obsidian/55 p-3 md:border-b-0 md:border-r">
          <button
            ref={newProfileBtnRef}
            type="button"
            onClick={() => {
              const created = onCreate('New profile');
              setSelectedId(created.id);
            }}
            className="mb-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-wb-line bg-wb-elevated px-3 py-1.5 text-[12px] font-medium text-wb-text transition hover:border-wb-line-strong hover:bg-wb-hover"
          >
            <Plus size={13} aria-hidden="true" />
            New profile
          </button>

          <div className="wb-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
            {profiles.length === 0 ? (
              <p className="m-0 px-2 py-6 text-center text-[11.5px] text-wb-dim">No profiles yet.</p>
            ) : (
              profiles.map((profile) => {
                const isSelected = selected?.id === profile.id;
                const isActive = activeId === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => setSelectedId(profile.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12.5px] text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text aria-[current=true]:bg-wb-elevated aria-[current=true]:text-wb-text"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`size-1.5 flex-none rounded-full ${isActive ? 'wb-dot-glow bg-wb-method-get' : 'bg-wb-line-strong'}`} aria-hidden="true" />
                      <span className="truncate font-medium">{profile.name}</span>
                    </span>
                    <span className="flex-none font-mono text-[10px] text-wb-dim">
                      {profile.variables.filter((v) => v.enabled && v.key.trim()).length}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Editor */}
        <div className="wb-scroll flex min-h-0 flex-col gap-4 overflow-y-auto p-5">
          {!selected ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <p className="m-0 text-[13px] font-medium text-wb-text">Create your first profile</p>
              <p className="m-0 mt-1 max-w-xs text-[12px] text-wb-dim">
                Group values like <code className="font-mono text-wb-accent-soft">baseUrl</code> or <code className="font-mono text-wb-accent-soft">apiVersion</code> under Development, Staging, or Production.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    required
                    aria-label="Profile name"
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={nameError ? nameErrorId : undefined}
                    value={nameDraft}
                    onChange={(event) => {
                      const next = event.target.value;
                      setNameDraft(next);
                      if (!next.trim()) {
                        setNameError('Profile name cannot be empty.');
                        return;
                      }
                      setNameError(null);
                      onRename(selected.id, next);
                    }}
                    onBlur={() => {
                      if (!nameDraft.trim()) {
                        setNameDraft(selected.name);
                        setNameError(null);
                      }
                    }}
                    className={`min-w-[10rem] flex-1 rounded-lg border bg-wb-obsidian px-3 py-1.5 text-[13px] font-semibold text-wb-text outline-none ${
                      nameError ? 'border-wb-method-delete focus:border-wb-method-delete' : 'border-wb-line focus:border-wb-accent/60'
                    }`}
                  />

                  <div className="flex flex-none items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelect(activeId === selected.id ? null : selected.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                        activeId === selected.id
                          ? 'border-wb-method-get/30 bg-wb-method-get/12 text-wb-method-get'
                          : 'border-wb-line bg-wb-elevated text-wb-text hover:bg-wb-hover'
                      }`}
                    >
                      {activeId === selected.id && <Check size={12} aria-hidden="true" />}
                      {activeId === selected.id ? 'Active' : 'Set active'}
                    </button>
                    {shared && (
                      <button
                        type="button"
                        onClick={() => void shared.onShareProfile(selected).then((ok) => { if (ok) setSection('shared'); })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-wb-line bg-wb-elevated px-2.5 py-1.5 text-[11.5px] font-medium text-wb-text transition hover:bg-wb-hover"
                      >
                        <Share2 size={12} aria-hidden="true" />
                        Share this profile
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Duplicate profile"
                      title="Duplicate profile"
                      onClick={() => {
                        const copy = onDuplicate(selected.id);
                        if (copy) setSelectedId(copy.id);
                      }}
                      className="flex size-8 items-center justify-center rounded-lg border border-wb-line bg-wb-elevated text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
                    >
                      <Copy size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete profile"
                      title="Delete profile"
                      onClick={() => setConfirmDeleteId(selected.id)}
                      className="flex size-8 items-center justify-center rounded-lg border border-wb-line bg-wb-elevated text-wb-muted transition hover:border-wb-method-delete/30 hover:bg-wb-method-delete/12 hover:text-wb-method-delete"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="min-h-[18px]">
                  {nameError && (
                    <p id={nameErrorId} role="alert" className="m-0 text-[11.5px] font-medium text-wb-method-delete">
                      {nameError}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Variables</span>
                  <button
                    type="button"
                    onClick={() => addVariable(selected)}
                    className="rounded-md border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-accent-soft"
                  >
                    + Add Row
                  </button>
                </div>

                {selected.variables.length === 0 ? (
                  <p className="m-0 rounded-xl border border-dashed border-wb-line px-3 py-6 text-center text-[12px] text-wb-dim">
                    No variables in this profile yet.
                  </p>
                ) : (
                  selected.variables.map((row, idx) => (
                    <div
                      key={row.id}
                      className="group flex items-center gap-2 rounded-xl border border-wb-line bg-wb-obsidian/70 p-1.5 transition hover:border-wb-line-strong focus-within:border-wb-accent/45"
                    >
                      <button
                        type="button"
                        role="switch"
                        aria-checked={row.enabled}
                        aria-label={`Enable profile variable ${idx + 1}`}
                        onClick={() => updateRow(selected, row.id, { enabled: !row.enabled })}
                        className={`relative ml-1 flex h-4 w-7 flex-none items-center rounded-full border-0 p-0.5 transition ${row.enabled ? 'bg-wb-accent' : 'bg-wb-line-strong'}`}
                      >
                        <span className={`size-3 rounded-full bg-wb-on-accent transition-transform ${row.enabled ? 'translate-x-3' : 'translate-x-0'}`} />
                      </button>
                      <input
                        type="text"
                        aria-label={`Profile variable ${idx + 1} name`}
                        value={row.key}
                        placeholder="Key (e.g. baseUrl)"
                        onChange={(event) => updateRow(selected, row.id, { key: event.target.value })}
                        className="min-w-0 flex-1 border-0 border-r border-wb-line bg-transparent px-2 py-1 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim"
                      />
                      <input
                        type="text"
                        aria-label={`Profile variable ${idx + 1} value`}
                        value={row.value}
                        placeholder="Value"
                        autoComplete="off"
                        onChange={(event) => updateRow(selected, row.id, { value: event.target.value })}
                        className="min-w-0 flex-1 border-0 bg-transparent px-2 py-1 font-mono text-[12px] text-wb-muted outline-none placeholder:text-wb-dim focus:text-wb-text"
                      />
                      <button
                        type="button"
                        aria-label={`Remove profile variable ${idx + 1}`}
                        onClick={() => onChangeVariables(selected.id, selected.variables.filter((r) => r.id !== row.id))}
                        className="flex size-7 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-dim transition hover:bg-wb-method-delete/12 hover:text-wb-method-delete"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <p className="m-0 text-[11px] text-wb-dim">
                Precedence: request <strong className="text-wb-muted">Draft variables</strong> override active <strong className="text-wb-muted">Profile</strong> values.
              </p>
            </>
          )}
        </div>
      </div>
      )}
      {/* Nested top-layer confirm dialog so it stays above the native Profiles modal */}
      <dialog
        ref={confirmDialogRef}
        role="alertdialog"
        aria-labelledby={confirmTitleId}
        aria-describedby={confirmDescId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(event) => {
          event.stopPropagation();
        }}
        onClose={(event) => {
          event.stopPropagation();
          event.currentTarget.returnValue = '';
          setConfirmDeleteId(null);
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          confirmPressedOutsideRef.current = isOutside(confirmDialogRef.current, event);
        }}
        onPointerUp={(event) => {
          event.stopPropagation();
          if (confirmPressedOutsideRef.current && isOutside(confirmDialogRef.current, event)) event.currentTarget.close();
        }}
        className="wb-glass-bar m-auto w-[min(92vw,26rem)] rounded-2xl border border-wb-line-strong bg-wb-panel p-5 text-wb-text backdrop:bg-scrim backdrop:backdrop-blur-xs"
      >
        {pendingDelete && (
          <div className="flex flex-col gap-3">
            <h2 id={confirmTitleId} className="m-0 text-[15px] font-semibold text-wb-text">
              {`Delete "${pendingDelete.name}"?`}
            </h2>
            <p id={confirmDescId} className="m-0 text-[12.5px] leading-relaxed text-wb-muted">
              {pendingDelete.variables.length > 0
                ? `This removes its ${pendingDelete.variables.length} ${pendingDelete.variables.length === 1 ? 'variable' : 'variables'} from this browser. `
                : ''}
              This cannot be undone.
            </p>
            <div className="mt-1 flex justify-end gap-2">
              <Button onClick={() => setConfirmDeleteId(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const targetId = pendingDelete.id;
                  const remaining = profiles.filter((p) => p.id !== targetId);
                  focusNewProfileRef.current = remaining.length === 0;
                  setConfirmDeleteId(null);
                  onDelete(targetId);
                  setSelectedId(remaining[0]?.id ?? null);
                }}
              >
                Delete profile
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </dialog>
  );
}
