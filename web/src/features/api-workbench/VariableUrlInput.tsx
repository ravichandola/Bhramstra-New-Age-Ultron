import { AlertCircle, Check, ExternalLink } from 'lucide-react';
import { isCredentialName } from '@bhramastra/api-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RequestRow } from './RequestRows';

interface UrlSegment {
  text: string;
  varName?: string;
}

const VAR_RE = /(\{\{\s*([^}\s]+)\s*\}\})/g;

function splitUrlVariables(url: string): UrlSegment[] {
  const parts: UrlSegment[] = [];
  let cursor = 0;
  for (const match of url.matchAll(VAR_RE)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const name = match[2] ?? '';
    if (start > cursor) parts.push({ text: url.slice(cursor, start) });
    parts.push({ text: raw, varName: name });
    cursor = start + raw.length;
  }
  if (cursor < url.length) parts.push({ text: url.slice(cursor) });
  return parts;
}

/**
 * Postman-style URL input with Draft + Profile precedence:
 * - Renders `{{variable}}` tokens highlighted in place (orange if defined, rose if unresolved).
 * - Hovering a `{{variable}}` opens an inline floating popover to inspect and edit its value directly.
 */
export function VariableUrlInput({
  value,
  variables,
  profileName,
  profileVariables = [],
  placeholder,
  onChange,
  onUpdateVariable,
  onUpdateProfileVariable,
  onOpenVariablesTab,
  onOpenProfiles,
}: {
  value: string;
  variables: RequestRow[];
  profileName?: string;
  profileVariables?: RequestRow[];
  placeholder?: string;
  onChange: (next: string) => void;
  onUpdateVariable: (name: string, nextValue: string) => void;
  onUpdateProfileVariable?: (name: string, nextValue: string) => void;
  onOpenVariablesTab: () => void;
  onOpenProfiles?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const [hovered, setHovered] = useState<{ name: string; left: number } | null>(null);
  const [popoverFocused, setPopoverFocused] = useState(false);

  const segments = useMemo(() => splitUrlVariables(value), [value]);
  const draftMap = useMemo(() => {
    const map = new Map<string, RequestRow>();
    for (const row of variables) {
      const name = row.key.trim();
      if (name) map.set(name, row);
    }
    return map;
  }, [variables]);


  const profileMap = useMemo(() => {
    const map = new Map<string, RequestRow>();
    for (const row of profileVariables) {
      const name = row.key.trim();
      if (row.enabled && name) map.set(name, row);
    }
    return map;
  }, [profileVariables]);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!popoverFocused) setHovered(null);
    }, 180);
  };

  useEffect(() => () => clearCloseTimer(), []);

  useEffect(() => {
    if (!hovered) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverFocused(false);
        setHovered(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hovered]);

  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) {
      mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  const hitTestVariable = (clientX: number): { name: string; left: number } | null => {
    const mirror = mirrorRef.current;
    const wrap = wrapRef.current;
    if (!mirror || !wrap) return null;
    const wrapRect = wrap.getBoundingClientRect();
    const spans = mirror.querySelectorAll<HTMLElement>('[data-var-name]');
    for (const span of spans) {
      const rect = span.getBoundingClientRect();
      if (clientX >= rect.left - 2 && clientX <= rect.right + 2) {
        const name = span.dataset.varName;
        if (!name) continue;
        const maxLeft = Math.max(0, wrapRect.width - 300);
        const left = Math.min(Math.max(0, rect.left - wrapRect.left), maxLeft);
        return { name, left };
      }
    }
    return null;
  };

  const profileRow = hovered ? profileMap.get(hovered.name) : undefined;
  // An empty draft value does not win over a profile value (see draftOverrides).
  const draftCandidate = hovered ? draftMap.get(hovered.name) : undefined;
  const draftRow = draftCandidate && (draftCandidate.value !== '' || !profileRow) ? draftCandidate : undefined;
  const activeSource: 'draft' | 'profile' | 'missing' = draftRow
    ? 'draft'
    : profileRow
      ? 'profile'
      : 'missing';
  const activeValue = activeSource === 'draft' ? draftRow?.value ?? '' : activeSource === 'profile' ? profileRow?.value ?? '' : '';
  const isDefined = (name: string) => draftMap.has(name) || profileMap.has(name);

  const handleEditValue = (name: string, nextValue: string) => {
    // A credential never goes into a profile, which is kept in this browser. It stays in this draft only.
    if (isCredentialName(name)) {
      onUpdateVariable(name, nextValue);
    } else if (activeSource === 'draft') {
      onUpdateVariable(name, nextValue);
    } else if (activeSource === 'profile' && onUpdateProfileVariable) {
      onUpdateProfileVariable(name, nextValue);
    } else if (profileName && onUpdateProfileVariable) {
      onUpdateProfileVariable(name, nextValue);
    } else {
      onUpdateVariable(name, nextValue);
    }
  };

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1">
      {/* Exact font-matched mirror layer behind the native input */}
      <div
        ref={mirrorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre px-3 py-2 font-mono text-[13px] text-wb-text"
      >
        {value ? (
          segments.map((seg, idx) =>
            seg.varName ? (
              <span
                key={`${seg.varName}-${idx}`}
                data-var-name={seg.varName}
                className={`rounded-sm ${
                  isDefined(seg.varName)
                    ? 'bg-wb-accent/14 text-wb-accent-soft'
                    : 'bg-wb-method-delete/14 text-wb-method-delete underline decoration-wavy underline-offset-2'
                }`}
              >
                {seg.text}
              </span>
            ) : (
              <span key={idx}>{seg.text}</span>
            ),
          )
        ) : (
          <span className="text-wb-dim">{placeholder}</span>
        )}
      </div>

      {/* Real native input: keeps typing, paste, selection, keyboard & test labels 100% intact */}
      <input
        ref={inputRef}
        type="text"
        aria-label="Request URL"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onScroll={syncScroll}
        onChange={(event) => {
          onChange(event.target.value);
          syncScroll();
        }}
        onMouseMove={(event) => {
          const hit = hitTestVariable(event.clientX);
          if (hit) {
            clearCloseTimer();
            setHovered((prev) => (prev?.name === hit.name && Math.abs(prev.left - hit.left) < 4 ? prev : hit));
          } else if (!popoverFocused) {
            scheduleClose();
          }
        }}
        onMouseLeave={() => {
          if (!popoverFocused) scheduleClose();
        }}
        className="relative z-[1] w-full min-w-0 border-0 bg-transparent px-3 py-2 font-mono text-[13px] text-transparent caret-wb-text outline-none placeholder:text-transparent selection:bg-wb-method-put/30 selection:text-transparent"
      />

      {/* Floating Variable Inspector & Inline Editor */}
      {hovered && (
        <div
          role="region"
          aria-label={`Variable ${hovered.name}`}
          style={{ left: hovered.left }}
          onMouseEnter={clearCloseTimer}
          onMouseLeave={() => {
            if (!popoverFocused) scheduleClose();
          }}
          onFocus={() => {
            clearCloseTimer();
            setPopoverFocused(true);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setPopoverFocused(false);
              scheduleClose();
            }
          }}
          className="wb-glass-bar absolute top-full z-40 mt-2 w-[min(90vw,310px)] rounded-xl border border-wb-line-strong bg-wb-panel p-3 text-wb-text"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[12px] font-semibold">
              <span
                className={`inline-flex size-4 flex-none items-center justify-center rounded-sm text-[10px] font-bold ${
                  activeSource === 'profile'
                    ? 'bg-wb-method-get/18 text-wb-method-get'
                    : activeSource === 'draft'
                      ? 'bg-wb-accent/18 text-wb-accent-soft'
                      : 'bg-wb-method-delete/18 text-wb-method-delete'
                }`}
              >
                {activeSource === 'profile' ? 'P' : 'V'}
              </span>
              <span className="truncate text-wb-text">{`{{${hovered.name}}}`}</span>
            </span>

            <span
              className={`inline-flex max-w-[130px] flex-none items-center gap-1 truncate rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                activeSource === 'profile'
                  ? 'bg-wb-method-get/12 text-wb-method-get'
                  : activeSource === 'draft'
                    ? 'bg-wb-accent/12 text-wb-accent-soft'
                    : 'bg-wb-method-delete/12 text-wb-method-delete'
              }`}
            >
              {activeSource === 'profile' ? (
                <>
                  <Check size={10} aria-hidden="true" />
                  <span className="truncate">{profileName}</span>
                </>
              ) : activeSource === 'draft' ? (
                <>
                  <Check size={10} aria-hidden="true" />
                  Draft
                </>
              ) : (
                <>
                  <AlertCircle size={10} aria-hidden="true" />
                  Unresolved
                </>
              )}
            </span>
          </div>

          <label className="mb-1 block text-[10.5px] font-medium uppercase tracking-wider text-wb-dim">
            Current value
          </label>
          <input
            type="text"
            aria-label={`Value for ${hovered.name}`}
            value={activeValue}
            placeholder="Enter value (e.g. https://api.example.com)"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => handleEditValue(hovered.name, event.target.value)}
            className="w-full rounded-lg border border-wb-line bg-wb-obsidian px-2.5 py-1.5 font-mono text-[12px] text-wb-text outline-none transition placeholder:text-wb-dim focus:border-wb-accent/60"
          />

          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate text-wb-dim">
              {activeSource === 'profile'
                ? 'Updates profile across requests'
                : activeSource === 'draft'
                  ? 'Overrides profile for this request'
                  : profileName
                    ? `Saves into ${profileName}`
                    : 'Saves as draft variable'}
            </span>
            <button
              type="button"
              onClick={() => {
                setPopoverFocused(false);
                setHovered(null);
                if (activeSource === 'profile' && onOpenProfiles) onOpenProfiles();
                else onOpenVariablesTab();
              }}
              className="inline-flex flex-none items-center gap-1 border-0 bg-transparent p-0 font-medium text-wb-accent-soft transition hover:underline"
            >
              {activeSource === 'profile' && onOpenProfiles ? 'Profiles' : 'Variables'}
              <ExternalLink size={11} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
