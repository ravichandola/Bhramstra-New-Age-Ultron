import { useEffect, useState } from 'react';
import { cx } from './cx';

export type AvatarSize = 'small' | 'default' | 'large';

const SIZE: Record<AvatarSize, string> = {
  small: 'size-7 text-[11px]',
  default: 'size-8 text-[12px]',
  large: 'size-10 text-[14px]',
};

/** Up to two initials from a name: "Neha Rao" is "NR". */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export interface AvatarProps {
  name: string;
  /** Picture address. Falls back to initials when missing or when it fails to load. */
  src?: string | null;
  size?: AvatarSize;
  /**
   * Off (the default) when the name is written next to the avatar, so it is not read twice.
   * On when the avatar stands alone: it is then an image named after the person.
   */
  labelled?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** A person's picture, or their initials, in a circle. */
export function Avatar({ name, src, size = 'default', labelled = false, className, 'data-testid': testId }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const showImage = Boolean(src) && !broken;
  return (
    <span
      data-testid={testId}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? name : undefined}
      aria-hidden={labelled ? undefined : true}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full border border-accent/60 bg-accent/15 font-bold text-accent-text',
        SIZE[size],
        className,
      )}
    >
      {showImage ? (
        <img src={src ?? undefined} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setBroken(true)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
