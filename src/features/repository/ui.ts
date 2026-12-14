export const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent disabled:opacity-70 aria-[invalid=true]:border-danger';

export const iconButton =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-btn)] text-muted transition-colors hover:bg-card hover:text-text disabled:pointer-events-none disabled:opacity-30';

/** Keeps the main action in reach at the bottom of the panel however long the list above is. Undoes the panel's padding. */
export const actionBar = 'sticky -bottom-4 z-10 -mx-4 -mb-4 flex flex-col gap-2 border-t border-line bg-bg px-4 py-3';

export const listCard = 'rounded-[var(--radius-btn)] border border-line bg-bg/40';

export const progressBar =
  'h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full border-0 bg-line [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent';
