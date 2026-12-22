import { useEffect, useState } from 'react';

const SPLASH_DURATION_MS = 1250;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Playful Postman-style launch splash shown once when entering API Workbench focus mode (`#/workbench?focus=1`).
 * Two minimalist cartoon warriors dash in for one crisp axe smash with a shockwave and spark burst, then fade away.
 * Clicking anywhere or pressing Escape skips it immediately; skipped automatically under reduced motion.
 */
export function FocusLaunchSplash({ onDone }: { onDone?: () => void }) {
  const [visible, setVisible] = useState(() => !prefersReducedMotion());

  useEffect(() => {
    if (!visible) {
      onDone?.();
      return;
    }
    const timer = window.setTimeout(() => {
      setVisible(false);
      onDone?.();
    }, SPLASH_DURATION_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        setVisible(false);
        onDone?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, onDone]);

  if (!visible) return null;

  const skip = () => {
    setVisible(false);
    onDone?.();
  };

  return (
    <div
      role="status"
      aria-label="Launching API Workbench"
      onClick={skip}
      className="wb-splash-overlay fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center bg-wb-obsidian/96 backdrop-blur-md"
    >
      {/* Ambient center glow */}
      <div className="wb-splash-halo pointer-events-none absolute size-[28rem] rounded-full" aria-hidden="true" />

      {/* Arena: shakes once at the exact moment of impact */}
      <div className="wb-splash-arena relative flex flex-col items-center gap-4">
        <svg
          viewBox="0 0 360 210"
          className="h-auto w-[min(86vw,380px)] overflow-visible"
          aria-hidden="true"
        >
          {/* Ground shadow */}
          <ellipse cx="180" cy="182" rx="110" ry="9" className="fill-wb-line opacity-65" />

          {/* Shockwave ring at clash point (180, 96) */}
          <circle
            cx="180"
            cy="96"
            r="14"
            fill="none"
            stroke="var(--wb-accent-end)"
            strokeWidth="3"
            className="wb-clash-ring"
          />
          <circle
            cx="180"
            cy="96"
            r="8"
            fill="none"
            stroke="var(--wb-accent-soft)"
            strokeWidth="2"
            className="wb-clash-ring-delayed"
          />

          {/* Spark rays radiating from center clash (outer static translate keeps CSS scale centered) */}
          <g transform="translate(180 96)">
            <g className="wb-clash-sparks">
              <line x1="0" y1="-16" x2="0" y2="-48" stroke="var(--wb-accent-soft)" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="0" y1="16" x2="0" y2="44" stroke="var(--wb-accent)" strokeWidth="3" strokeLinecap="round" />
              <line x1="-18" y1="-16" x2="-42" y2="-38" stroke="var(--wb-method-post)" strokeWidth="3" strokeLinecap="round" />
              <line x1="18" y1="-16" x2="42" y2="-38" stroke="var(--wb-method-post)" strokeWidth="3" strokeLinecap="round" />
              <line x1="-22" y1="8" x2="-48" y2="20" stroke="var(--wb-accent-end)" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="22" y1="8" x2="48" y2="20" stroke="var(--wb-accent-end)" strokeWidth="2.5" strokeLinecap="round" />
              <circle cx="-30" cy="-50" r="3" fill="var(--wb-accent-soft)" />
              <circle cx="34" cy="-46" r="2.5" fill="var(--wb-method-post)" />
              <circle cx="0" cy="-60" r="3.5" fill="var(--wb-accent-end)" />
              <circle cx="-46" cy="-14" r="2.5" fill="var(--wb-accent)" />
              <circle cx="48" cy="-12" r="2.5" fill="var(--wb-accent)" />
            </g>
          </g>

          {/* Left Cartoon Warrior + Battle Axe */}
          <g className="wb-warrior-left">
            {/* Cape / plume */}
            <path d="M84 108 C64 118 58 144 68 164 L92 152 Z" fill="var(--wb-accent)" opacity="0.85" />
            {/* Legs */}
            <rect x="92" y="148" width="12" height="28" rx="6" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2" />
            <rect x="114" y="148" width="12" height="28" rx="6" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2" />
            {/* Rounded body */}
            <rect x="86" y="102" width="46" height="52" rx="18" fill="var(--wb-panel)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Chest stripe */}
            <rect x="98" y="118" width="22" height="6" rx="3" fill="var(--wb-accent)" />
            {/* Head */}
            <circle cx="109" cy="82" r="21" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Helmet crest */}
            <path d="M100 62 C104 48 118 48 122 62 Z" fill="var(--wb-accent)" />
            {/* Glowing fierce-cute eyes */}
            <rect x="108" y="76" width="16" height="10" rx="5" fill="var(--wb-obsidian)" />
            <circle cx="114" cy="81" r="2.4" fill="var(--wb-accent-soft)" />
            <circle cx="120.5" cy="81" r="2.4" fill="var(--wb-accent-soft)" />
            {/* Swinging Axe Group (pivots at shoulder 126, 118) */}
            <g className="wb-axe-left">
              <rect x="122" y="34" width="7" height="90" rx="3.5" fill="var(--wb-muted)" transform="rotate(24 125 118)" />
              <g transform="rotate(24 125 118)">
                <path
                  d="M126 36 C144 26 164 34 166 56 C164 76 144 82 126 70 Z"
                  fill="var(--wb-accent)"
                  stroke="var(--wb-accent-soft)"
                  strokeWidth="2"
                />
                <path
                  d="M156 38 C163 45 164 62 156 70"
                  fill="none"
                  stroke="var(--wb-on-accent)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  opacity="0.7"
                />
              </g>
              {/* Hand */}
              <circle cx="127" cy="118" r="7" fill="var(--wb-elevated)" stroke="var(--wb-accent)" strokeWidth="2" />
            </g>
          </g>

          {/* Right Cartoon Warrior + Battle Axe (mirrored vibe) */}
          <g className="wb-warrior-right">
            {/* Cape */}
            <path d="M276 108 C296 118 302 144 292 164 L268 152 Z" fill="var(--wb-method-put)" opacity="0.82" />
            {/* Legs */}
            <rect x="256" y="148" width="12" height="28" rx="6" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2" />
            <rect x="234" y="148" width="12" height="28" rx="6" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2" />
            {/* Rounded body */}
            <rect x="228" y="102" width="46" height="52" rx="18" fill="var(--wb-panel)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Chest stripe */}
            <rect x="240" y="118" width="22" height="6" rx="3" fill="var(--wb-method-put)" />
            {/* Head */}
            <circle cx="251" cy="82" r="21" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Helmet crest */}
            <path d="M238 62 C242 48 256 48 260 62 Z" fill="var(--wb-method-put)" />
            {/* Glowing fierce-cute eyes */}
            <rect x="236" y="76" width="16" height="10" rx="5" fill="var(--wb-obsidian)" />
            <circle cx="239.5" cy="81" r="2.4" fill="var(--wb-text)" />
            <circle cx="246" cy="81" r="2.4" fill="var(--wb-text)" />
            {/* Swinging Axe Group (pivots at shoulder 234, 118) */}
            <g className="wb-axe-right">
              <rect x="231" y="34" width="7" height="90" rx="3.5" fill="var(--wb-muted)" transform="rotate(-24 235 118)" />
              <g transform="rotate(-24 235 118)">
                <path
                  d="M234 36 C216 26 196 34 194 56 C196 76 216 82 234 70 Z"
                  fill="var(--wb-method-put)"
                  stroke="var(--wb-text)"
                  strokeWidth="2"
                />
                <path
                  d="M204 38 C197 45 196 62 204 70"
                  fill="none"
                  stroke="var(--wb-on-accent)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  opacity="0.7"
                />
              </g>
              {/* Hand */}
              <circle cx="233" cy="118" r="7" fill="var(--wb-elevated)" stroke="var(--wb-method-put)" strokeWidth="2" />
            </g>
          </g>

          {/* Impact star flash right where both axes collide */}
          <g transform="translate(180 96)">
            <g className="wb-clash-flash">
              <polygon
                points="0,-24 6,-7 24,0 6,7 0,24 -6,7 -24,0 -6,-7"
                fill="var(--wb-on-accent)"
                opacity="0.95"
              />
              <polygon
                points="0,-16 4,-4 16,0 4,4 0,16 -4,4 -16,0 -4,-4"
                fill="var(--wb-method-post)"
              />
            </g>
          </g>
        </svg>

        <div className="wb-splash-caption flex flex-col items-center gap-1 text-center">
          <span className="text-[15px] font-semibold tracking-tight text-wb-text">API Workbench</span>
          <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-wb-muted">
            Entering focus mode
          </span>
        </div>
      </div>

      <span className="mt-8 font-mono text-[10.5px] text-wb-dim/70">Click anywhere or press Esc to skip</span>
    </div>
  );
}
