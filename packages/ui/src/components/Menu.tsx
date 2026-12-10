import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, type LucideIcon } from 'lucide-react';
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from 'react';
import { cx } from './cx';

/**
 * A dropdown menu on Radix, in the look of the panel's header menu. Radix gives the keyboard behaviour:
 * Enter, Space or Arrow Down opens it, arrows move, Escape closes and focus goes back to the trigger.
 *
 *   <Menu>
 *     <MenuTrigger asChild><button aria-label="More options">…</button></MenuTrigger>
 *     <MenuContent>
 *       <MenuItem icon={Copy} onSelect={copy}>Copy link</MenuItem>
 *       <MenuSeparator />
 *       <MenuItem tone="danger" icon={Trash2} onSelect={remove}>Delete</MenuItem>
 *     </MenuContent>
 *   </Menu>
 */
export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export const MenuGroup = DropdownMenu.Group;

export type MenuContentProps = ComponentPropsWithoutRef<typeof DropdownMenu.Content>;

/** The open menu, in a portal. Lines up with the trigger's end edge by default. */
export const MenuContent = forwardRef<ElementRef<typeof DropdownMenu.Content>, MenuContentProps>(function MenuContent(
  { align = 'end', sideOffset = 6, className, ...rest },
  ref,
) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        className={cx('animate-fade-in z-50 min-w-[196px] rounded-[var(--radius-card)] border border-line bg-card p-1.5 text-text shadow-lg', className)}
        {...rest}
      />
    </DropdownMenu.Portal>
  );
});

const ITEM =
  'flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40';

export type MenuItemTone = 'default' | 'danger';

export interface MenuItemProps extends ComponentPropsWithoutRef<typeof DropdownMenu.Item> {
  tone?: MenuItemTone;
  icon?: LucideIcon;
  /** Classes for the icon, replacing the default muted colour (e.g. `text-accent-text` for a highlighted action). */
  iconClassName?: string;
}

/** One action. Use `onSelect`, not `onClick`, so keyboard and pointer both run it. */
export const MenuItem = forwardRef<ElementRef<typeof DropdownMenu.Item>, MenuItemProps>(function MenuItem(
  { tone = 'default', icon: Icon, iconClassName, className, children, ...rest },
  ref,
) {
  return (
    <DropdownMenu.Item
      ref={ref}
      data-tone={tone}
      className={cx(ITEM, tone === 'danger' ? 'text-danger data-[highlighted]:bg-danger/10' : 'text-text data-[highlighted]:bg-bg', className)}
      {...rest}
    >
      {Icon && <Icon size={15} aria-hidden="true" className={iconClassName ?? (tone === 'danger' ? undefined : 'text-muted')} />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </DropdownMenu.Item>
  );
});

export const MenuRadioGroup = DropdownMenu.RadioGroup;

export interface MenuRadioItemProps extends ComponentPropsWithoutRef<typeof DropdownMenu.RadioItem> {
  /** Extra text at the end of the row, such as a role. */
  detail?: ReactNode;
}

/** One choice in a MenuRadioGroup. A check marks the chosen one. */
export const MenuRadioItem = forwardRef<ElementRef<typeof DropdownMenu.RadioItem>, MenuRadioItemProps>(function MenuRadioItem(
  { detail, className, children, ...rest },
  ref,
) {
  return (
    <DropdownMenu.RadioItem ref={ref} className={cx(ITEM, 'text-text data-[highlighted]:bg-bg', className)} {...rest}>
      <span className="flex w-[15px] justify-center">
        <DropdownMenu.ItemIndicator>
          <Check size={15} className="text-accent-text" aria-hidden="true" />
        </DropdownMenu.ItemIndicator>
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {detail && <span className="text-[11.5px] text-muted">{detail}</span>}
    </DropdownMenu.RadioItem>
  );
});

/** A small heading inside the menu, for a group of items. */
export const MenuLabel = forwardRef<ElementRef<typeof DropdownMenu.Label>, ComponentPropsWithoutRef<typeof DropdownMenu.Label>>(function MenuLabel(
  { className, ...rest },
  ref,
) {
  return <DropdownMenu.Label ref={ref} className={cx('px-3 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted', className)} {...rest} />;
});

export const MenuSeparator = forwardRef<ElementRef<typeof DropdownMenu.Separator>, ComponentPropsWithoutRef<typeof DropdownMenu.Separator>>(
  function MenuSeparator({ className, ...rest }, ref) {
    return <DropdownMenu.Separator ref={ref} className={cx('my-1 h-px bg-line', className)} {...rest} />;
  },
);
