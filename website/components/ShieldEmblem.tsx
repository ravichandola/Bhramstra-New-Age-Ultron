import { useId } from 'react';

/** The Bhramastra emblem: a fire arrow through a bug, inside a hexagon shield. Ids are unique per instance. */
export function ShieldEmblem({ className = '' }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (name: string) => `${name}-${uid}`;
  const ref = (name: string) => `url(#${id(name)})`;

  return (
    <svg className={`sl-emblem ${className}`} viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <linearGradient id={id('fire')} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#ff2d3d" />
          <stop offset="0.55" stopColor="#ff6a1f" />
          <stop offset="1" stopColor="#ffc247" />
        </linearGradient>
        <radialGradient id={id('core')}>
          <stop offset="0" stopColor="#ff7a2f" stopOpacity="0.6" />
          <stop offset="1" stopColor="#ff7a2f" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id('domeFill')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.55" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="1" stopColor="#22d3ee" stopOpacity="0.26" />
        </radialGradient>
        <radialGradient id={id('domeMaskGrad')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.35" stopColor="#fff" stopOpacity="0.08" />
          <stop offset="1" stopColor="#fff" stopOpacity="1" />
        </radialGradient>
        <mask id={id('domeMask')}>
          <circle cx="100" cy="100" r="92" fill={ref('domeMaskGrad')} />
        </mask>
        <pattern id={id('hex')} width="17.32" height="30" patternUnits="userSpaceOnUse">
          <path d="M0 5L8.66 0L17.32 5V15L8.66 20L0 15ZM8.66 20V30" fill="none" stroke="#67e8f9" strokeWidth="0.9" />
        </pattern>
        <filter id={id('glow')} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.6" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <circle className="sl-core" cx="100" cy="100" r="70" fill={ref('core')} />
      <g className="sl-dome">
        <circle cx="100" cy="100" r="92" fill={ref('hex')} mask={ref('domeMask')} opacity="0.7" />
        <circle cx="100" cy="100" r="92" fill={ref('domeFill')} />
      </g>
      <circle className="sl-dome-ring" cx="100" cy="100" r="92" fill="none" stroke="#67e8f9" strokeWidth="1.6" filter={ref('glow')} />

      <g className="sl-bug" fill="rgba(34,211,238,0.10)" stroke="#67e8f9" strokeWidth="3.2" strokeLinecap="round" filter={ref('glow')}>
        <path d="M94 68Q89 58 80 55M106 68Q111 58 120 55" fill="none" />
        <circle cx="100" cy="76" r="9" />
        <ellipse cx="100" cy="108" rx="17" ry="23" />
        <path d="M100 87V130" fill="none" />
        <path d="M84 96L70 88M83 108H67M84 120L70 129M116 96L130 88M117 108H133M116 120L130 129" fill="none" />
      </g>

      <g className="sl-arrow" filter={ref('glow')}>
        <path d="M52 148L150 50" stroke="#04060c" strokeWidth="11" strokeLinecap="round" />
        <path d="M52 148L150 50" stroke={ref('fire')} strokeWidth="5.5" strokeLinecap="round" />
        <polygon points="166,34 138,44 156,62" fill={ref('fire')} stroke="#04060c" strokeWidth="2.4" strokeLinejoin="round" paintOrder="stroke" />
        <path d="M52 148h-13M52 148v13M59 141h-13M59 141v13M66 134h-13M66 134v13" stroke="#ffb020" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  );
}
