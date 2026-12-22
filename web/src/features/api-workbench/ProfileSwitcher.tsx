import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EnvironmentSummary } from '../../domain/environments';
import type { VariableProfile } from './variableProfiles';

/** Header dropdown for switching shared workspace environments and local variable Profiles. */
export function ProfileSwitcher({
  profiles,
  activeProfile,
  onSelect,
  onManage,
  sharedEnvironments = [],
  activeSharedId = null,
  onSelectShared,
}: {
  profiles: VariableProfile[];
  activeProfile: VariableProfile | null;
  onSelect: (id: string | null) => void;
  onManage: () => void;
  sharedEnvironments?: EnvironmentSummary[];
  activeSharedId?: string | null;
  onSelectShared?: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeShared = sharedEnvironments.find((e) => e.id === activeSharedId) ?? null;
  const triggerLabel = activeProfile
    ? activeProfile.name
    : activeShared
      ? activeShared.name
      : 'No profile';
  const dotClass = activeShared?.kind === 'production'
    ? 'bg-wb-method-delete'
    : activeProfile || activeShared
      ? 'wb-dot-glow bg-wb-method-get'
      : 'bg-wb-dim';

  return (
    <div ref={rootRef} className="relative flex-none">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Variable profile"
        title="Switch reusable variable profile or shared environment"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-lg border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11.5px] font-medium text-wb-text transition hover:border-wb-line-strong hover:bg-wb-hover"
      >
        <span
          className={`size-1.5 flex-none rounded-full ${dotClass}`}
          aria-hidden="true"
        />
        <span className="max-w-[7.5rem] truncate">{triggerLabel}</span>
        <ChevronDown size={12} className={`flex-none text-wb-dim transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Variable profiles"
          className="wb-glass-bar absolute right-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-xl border border-wb-line-strong bg-wb-panel p-1.5 text-wb-text"
        >
          {onSelectShared && (
            <>
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-wb-dim">
                Shared environments
              </div>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={activeShared === null}
                onClick={() => {
                  onSelectShared(null);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text"
              >
                <span className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-wb-dim" aria-hidden="true" />
                  None
                </span>
                {activeShared === null && <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
              </button>
              {sharedEnvironments.map((env) => {
                const active = activeShared?.id === env.id;
                return (
                  <button
                    key={env.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onSelectShared(env.id);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-wb-text transition hover:bg-wb-elevated"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`size-1.5 flex-none rounded-full ${env.kind === 'production' ? 'bg-wb-method-delete' : active ? 'wb-dot-glow bg-wb-method-get' : 'bg-wb-line-strong'}`} aria-hidden="true" />
                      <span className="min-w-0 truncate">{env.name}</span>
                    </span>
                    <span className="flex flex-none items-center gap-1.5">
                      <span className="rounded bg-wb-obsidian px-1.5 py-px font-mono text-[9.5px] uppercase text-wb-dim">{env.kind === 'production' ? 'PROD' : env.kind}</span>
                      {active && <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
                    </span>
                  </button>
                );
              })}
              <div className="my-1.5 h-px bg-wb-line" aria-hidden="true" />
            </>
          )}

          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-wb-dim">
            {onSelectShared ? 'On this computer' : 'Profiles (Variable Sets)'}
          </div>

          <button
            type="button"
            role="menuitemradio"
            aria-checked={activeProfile === null}
            onClick={() => {
              onSelect(null);
              setOpen(false);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text"
          >
            <span className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-wb-dim" aria-hidden="true" />
              No profile
            </span>
            {activeProfile === null && <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
          </button>

          {profiles.map((profile) => {
            const active = activeProfile?.id === profile.id;
            const count = profile.variables.filter((v) => v.enabled && v.key.trim()).length;
            return (
              <button
                key={profile.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onSelect(profile.id);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-wb-text transition hover:bg-wb-elevated"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`size-1.5 flex-none rounded-full ${active ? 'wb-dot-glow bg-wb-method-get' : 'bg-wb-line-strong'}`} aria-hidden="true" />
                  <span className="min-w-0 truncate">{profile.name}</span>
                </span>
                <span className="flex flex-none items-center gap-1.5">
                  <span className="rounded bg-wb-obsidian px-1.5 py-px font-mono text-[10px] text-wb-dim">{count}</span>
                  {active && <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
                </span>
              </button>
            );
          })}

          <div className="my-1.5 h-px bg-wb-line" aria-hidden="true" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
            className="flex w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-[12px] font-medium text-wb-accent-soft transition hover:bg-wb-elevated"
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            Manage profiles…
          </button>
        </div>
      )}
    </div>
  );
}
