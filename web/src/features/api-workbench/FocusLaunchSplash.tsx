import { useEffect, useState } from 'react';

const SPLASH_DURATION_MS = 1650;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Raw Norse-mythology launch splash for API Workbench focus mode (`#/workbench?focus=1`):
 * two rugged silhouettes sprint in — the attacker leaps sky-high to bring a heavy battle axe crashing down,
 * while the defender plants low, skidding dust, bracing his axe overhead for one thunderous lightning-split block.
 * Click anywhere or press Escape to skip immediately; skipped automatically under reduced motion.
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
      className="wb-splash-overlay fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-wb-obsidian/98 backdrop-blur-md"
    >
      {/* Storm halo & brief lightning flash wash */}
      <div className="wb-splash-halo pointer-events-none absolute size-[34rem] rounded-full" aria-hidden="true" />
      <div className="wb-sky-flash pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="wb-splash-arena relative flex flex-col items-center gap-3">
        <svg
          viewBox="0 0 460 260"
          className="h-auto w-[min(94vw,540px)] overflow-visible"
          aria-hidden="true"
        >
          {/* Distant horizon / jagged stone ridge */}
          <path
            d="M0 220 L54 198 L112 214 L182 192 L248 206 L318 188 L392 212 L460 202 L460 260 L0 260 Z"
            fill="var(--wb-panel)"
            opacity="0.7"
          />
          <line x1="20" y1="224" x2="440" y2="224" stroke="var(--wb-line-strong)" strokeWidth="2" opacity="0.65" />

          {/* Cracked earth shockwave beneath defender at impact */}
          <g transform="translate(262 224)">
            <g className="wb-ground-crack">
              <ellipse cx="0" cy="0" rx="58" ry="8" fill="none" stroke="var(--wb-accent-end)" strokeWidth="2" />
              <path d="M-18 0 L-44 -14 M-26 2 L-56 12 M16 0 L46 -12 M22 2 L54 10 M0 2 L-8 18 M6 2 L18 16" stroke="var(--wb-accent)" strokeWidth="2.5" strokeLinecap="round" />
            </g>
          </g>

          {/* Subtle Norse runic ring flashing behind clash */}
          <g transform="translate(242 132)">
            <g className="wb-rune-ring">
              <circle cx="0" cy="0" r="54" fill="none" stroke="var(--wb-accent)" strokeWidth="1.5" strokeDasharray="8 6" opacity="0.65" />
              <circle cx="0" cy="0" r="64" fill="none" stroke="var(--wb-method-put)" strokeWidth="1" opacity="0.45" />
              <path d="M-4 -46 L4 -58 M0 -58 L0 -42" stroke="var(--wb-accent-soft)" strokeWidth="2" strokeLinecap="round" />
              <path d="M-4 46 L4 58 M0 58 L0 42" stroke="var(--wb-accent-soft)" strokeWidth="2" strokeLinecap="round" />
              <path d="M-54 -4 L-46 4 M-56 4 L-44 -4" stroke="var(--wb-method-put)" strokeWidth="2" strokeLinecap="round" />
              <path d="M54 -4 L46 4 M56 4 L44 -4" stroke="var(--wb-method-put)" strokeWidth="2" strokeLinecap="round" />
            </g>
          </g>

          {/* Sky-splitting Norse thunderbolt striking straight down onto the clash */}
          <g className="wb-thunderbolt">
            <path
              d="M254 -36 L228 24 L250 32 L222 86 L246 92 L242 132"
              fill="none"
              stroke="var(--wb-on-accent)"
              strokeWidth="4.5"
              strokeLinejoin="miter"
              strokeLinecap="round"
            />
            <path
              d="M254 -36 L228 24 L250 32 L222 86 L246 92 L242 132"
              fill="none"
              stroke="var(--wb-accent-soft)"
              strokeWidth="10"
              opacity="0.35"
              strokeLinejoin="miter"
              strokeLinecap="round"
            />
            {/* Secondary fork */}
            <path
              d="M228 24 L204 54 L216 62 L198 88"
              fill="none"
              stroke="var(--wb-method-put)"
              strokeWidth="2"
              opacity="0.85"
            />
          </g>

          {/* Left launch dust puff */}
          <g transform="translate(86 220)">
            <g className="wb-dust-left">
              <circle cx="-18" cy="0" r="8" fill="var(--wb-muted)" opacity="0.35" />
              <circle cx="-4" cy="-6" r="10" fill="var(--wb-dim)" opacity="0.32" />
              <circle cx="14" cy="-2" r="7" fill="var(--wb-muted)" opacity="0.28" />
            </g>
          </g>

          {/* Right skid dust puff */}
          <g transform="translate(302 220)">
            <g className="wb-dust-right">
              <circle cx="18" cy="0" r="9" fill="var(--wb-muted)" opacity="0.35" />
              <circle cx="4" cy="-7" r="11" fill="var(--wb-dim)" opacity="0.34" />
              <circle cx="-14" cy="-2" r="7" fill="var(--wb-muted)" opacity="0.28" />
            </g>
          </g>

          {/* LEFT NORSE GOD — Leaping Attacker (Fire/Amber) */}
          <g className="wb-norse-attacker">
            {/* Wild whipping cloak */}
            <path
              className="wb-cape-left"
              d="M158 134 C122 142 94 164 82 192 L124 186 L112 204 L162 178 Z"
              fill="var(--wb-accent)"
              opacity="0.9"
            />
            {/* Muscular boots/legs bent mid-leap */}
            <path
              d="M152 176 L132 198 L142 216 L154 212 L148 198 L166 184 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2"
            />
            <path
              d="M174 176 L192 194 L182 218 L194 218 L206 192 L188 172 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2"
            />
            {/* Broad angular torso & fur mantle */}
            <path
              d="M150 130 L194 128 L190 180 L152 180 Z"
              fill="var(--wb-panel)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2.5"
            />
            <path
              d="M144 128 L160 118 L186 118 L202 128 L194 140 L172 134 L152 140 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-accent)"
              strokeWidth="1.5"
            />
            {/* Head, horned helm & braided beard */}
            <path d="M164 118 L172 134 L184 126 L184 112 Z" fill="var(--wb-muted)" opacity="0.85" />
            <circle cx="176" cy="108" r="13" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Curved Norse horns */}
            <path d="M165 102 C152 94 150 82 158 76 C158 84 162 92 170 96 Z" fill="var(--wb-accent-soft)" />
            <path d="M187 100 C198 92 202 82 195 76 C194 84 190 92 184 96 Z" fill="var(--wb-accent-soft)" />
            {/* Fierce ember eye */}
            <polygon points="178,105 186,104 184,109 178,109" fill="var(--wb-accent-end)" />
            {/* Two-handed Heavy Battle Axe (pivots around shoulder 186, 134) */}
            <g className="wb-norse-axe-atk">
              {/* Long ash shaft */}
              <rect x="182" y="34" width="7" height="114" rx="3" fill="var(--wb-muted)" />
              <rect x="181" y="138" width="9" height="8" rx="2" fill="var(--wb-accent)" />
              {/* Heavy bearded crescent blade */}
              <path
                d="M187 36 C214 20 246 28 250 56 C246 84 222 100 202 84 C196 76 196 66 187 62 Z"
                fill="var(--wb-accent)"
                stroke="var(--wb-on-accent)"
                strokeWidth="2"
              />
              {/* Gleaming razor edge */}
              <path
                d="M236 31 C249 41 251 66 234 83"
                fill="none"
                stroke="var(--wb-on-accent)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              {/* Gripping gauntlets */}
              <circle cx="186" cy="130" r="6.5" fill="var(--wb-elevated)" stroke="var(--wb-accent)" strokeWidth="2" />
              <circle cx="185" cy="108" r="6" fill="var(--wb-elevated)" stroke="var(--wb-accent)" strokeWidth="2" />
            </g>
          </g>

          {/* RIGHT NORSE GOD — Braced Defender Blocking Overhead (Storm/Steel) */}
          <g className="wb-norse-defender">
            {/* Heavy battle cape flung back */}
            <path
              className="wb-cape-right"
              d="M286 154 C324 162 356 178 378 214 L322 206 L336 220 L282 194 Z"
              fill="var(--wb-method-put)"
              opacity="0.86"
            />
            {/* Wide low braced stance anchored on ground */}
            <path
              d="M266 188 L244 206 L236 224 L250 224 L258 210 L278 196 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2"
            />
            <path
              d="M288 188 L308 206 L320 224 L306 224 L296 208 L278 196 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2"
            />
            {/* Hunched braced muscular torso */}
            <path
              d="M254 150 L298 152 L292 194 L258 192 Z"
              fill="var(--wb-panel)"
              stroke="var(--wb-line-strong)"
              strokeWidth="2.5"
            />
            <path
              d="M248 148 L264 138 L292 140 L306 150 L296 162 L274 156 L254 162 Z"
              fill="var(--wb-elevated)"
              stroke="var(--wb-method-put)"
              strokeWidth="1.5"
            />
            {/* Head, winged Norse helm & thick beard */}
            <path d="M264 142 L258 158 L272 152 L276 138 Z" fill="var(--wb-muted)" opacity="0.85" />
            <circle cx="268" cy="132" r="13" fill="var(--wb-elevated)" stroke="var(--wb-line-strong)" strokeWidth="2.5" />
            {/* Swept wing crests */}
            <path d="M276 124 L298 106 L290 124 Z" fill="var(--wb-text)" opacity="0.85" />
            <path d="M260 124 L244 112 L254 128 Z" fill="var(--wb-text)" opacity="0.7" />
            {/* Glowing storm eye */}
            <polygon points="258,129 266,130 264,134 258,133" fill="var(--wb-method-put)" />
            {/* Defensive Great-Axe hoisted diagonally overhead to CATCH the slam */}
            <g className="wb-norse-axe-def">
              {/* Thick braced shaft held horizontally/diagonally overhead */}
              <rect x="206" y="128" width="112" height="7" rx="3" fill="var(--wb-muted)" transform="rotate(-12 262 132)" />
              <g transform="rotate(-12 262 132)">
                {/* Massive guard blade facing UP to absorb the strike */}
                <path
                  d="M214 130 C206 106 218 92 238 94 C252 96 254 116 244 130 Z"
                  fill="var(--wb-method-put)"
                  stroke="var(--wb-on-accent)"
                  strokeWidth="2"
                />
                <path
                  d="M216 99 C228 92 246 95 248 112"
                  fill="none"
                  stroke="var(--wb-on-accent)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
                {/* Bracing gauntlets gripping both sides of shaft */}
                <circle cx="248" cy="132" r="6.5" fill="var(--wb-elevated)" stroke="var(--wb-method-put)" strokeWidth="2" />
                <circle cx="290" cy="132" r="6.5" fill="var(--wb-elevated)" stroke="var(--wb-method-put)" strokeWidth="2" />
              </g>
            </g>
          </g>

          {/* Expanding shockwave rings centered at exact blade lock (242, 132) */}
          <circle
            cx="242"
            cy="132"
            r="16"
            fill="none"
            stroke="var(--wb-on-accent)"
            strokeWidth="3.5"
            className="wb-clash-ring"
          />
          <circle
            cx="242"
            cy="132"
            r="10"
            fill="none"
            stroke="var(--wb-accent-end)"
            strokeWidth="2.5"
            className="wb-clash-ring-delayed"
          />

          {/* Explosive metal sparks & fiery shards spraying sideways along the locked edges */}
          <g transform="translate(242 132)">
            <g className="wb-clash-sparks">
              <line x1="-14" y1="-8" x2="-68" y2="-36" stroke="var(--wb-accent-soft)" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="14" y1="-8" x2="72" y2="-32" stroke="var(--wb-on-accent)" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="-18" y1="6" x2="-74" y2="24" stroke="var(--wb-accent)" strokeWidth="3" strokeLinecap="round" />
              <line x1="18" y1="6" x2="78" y2="18" stroke="var(--wb-method-put)" strokeWidth="3" strokeLinecap="round" />
              <line x1="0" y1="-16" x2="-12" y2="-66" stroke="var(--wb-method-post)" strokeWidth="3" strokeLinecap="round" />
              <line x1="8" y1="-16" x2="26" y2="-60" stroke="var(--wb-accent-end)" strokeWidth="2.5" strokeLinecap="round" />
              <circle cx="-54" cy="-52" r="3.5" fill="var(--wb-method-post)" />
              <circle cx="58" cy="-48" r="3" fill="var(--wb-accent-soft)" />
              <circle cx="-86" cy="4" r="2.8" fill="var(--wb-accent-end)" />
              <circle cx="88" cy="-8" r="3" fill="var(--wb-on-accent)" />
              <circle cx="6" cy="-78" r="3.5" fill="var(--wb-accent-soft)" />
            </g>
          </g>

          {/* Raw blinding blade-lock star flash */}
          <g transform="translate(242 132)">
            <g className="wb-clash-flash">
              <polygon
                points="0,-32 7,-9 36,0 7,9 0,32 -7,9 -36,0 -7,-9"
                fill="var(--wb-on-accent)"
              />
              <polygon
                points="0,-18 4,-5 22,0 4,5 0,18 -4,5 -22,0 -4,-5"
                fill="var(--wb-method-post)"
              />
            </g>
          </g>
        </svg>

        <div className="wb-splash-caption flex flex-col items-center gap-1 text-center">
          <span className="text-[16px] font-semibold tracking-tight text-wb-text">API Workbench</span>
          <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-wb-accent-soft">
            Focus mode engaged
          </span>
        </div>
      </div>

      <span className="mt-7 font-mono text-[10.5px] text-wb-dim/70">Click anywhere or press Esc to skip</span>
    </div>
  );
}
