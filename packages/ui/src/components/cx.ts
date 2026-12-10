/** Joins class names, skipping empty and false values. */
export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

/** The focus ring every shared control uses, so keyboard focus looks the same in both apps. */
export const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
