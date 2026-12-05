interface StatTileProps {
  label: string;
  value: string;
  sublabel: string;
  mono?: boolean;
  testId?: string;
}

export function StatTile({
  label,
  value,
  sublabel,
  mono = false,
  testId,
}: StatTileProps) {
  return (
    <div
      data-testid={testId}
      className="theme-surface flex flex-col gap-1 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
        {label}
      </span>
      <span
        className={`text-[22px] font-bold leading-tight text-text ${
          mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {value}
      </span>
      <span className="text-[11.5px] text-accent-text">{sublabel}</span>
    </div>
  );
}
