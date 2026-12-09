import { useThemeStore } from '../theme/useThemeStore';

export function BrandLogo() {
  const logoVariant = useThemeStore((state) => state.logoVariant);

  return (
    <svg
      width="38"
      height="38"
      viewBox="0 0 48 48"
      role="img"
      aria-label="Bhramastra logo"
      data-testid="brand-logo"
      data-logo-variant={logoVariant}
      className="h-[38px] w-[38px] shrink-0"
    >
      <rect
        x=".5"
        y=".5"
        width="47"
        height="47"
        rx="12.5"
        fill="var(--logo-bg)"
      />
      <g transform="translate(1.5 1.4) scale(.94)">
        <g fill="none" stroke="var(--logo-b)" strokeWidth="4.4">
          <path d="M19 9.6H25.5A6.4 6.4 0 0 1 25.5 22.4H19" />
          <path d="M19 22.4H27A8 8 0 0 1 27 38.4H19" />
        </g>
        <polygon
          points="22,3 11.5,25 17,25 13.5,45 25,21 19.5,21 24.5,3"
          fill="var(--logo-bolt)"
          stroke="var(--logo-bg)"
          strokeWidth="1.6"
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      </g>
    </svg>
  );
}
