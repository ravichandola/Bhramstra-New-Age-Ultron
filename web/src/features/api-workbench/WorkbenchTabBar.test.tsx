import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchTab } from '../../application/workbenchTabs';
import { EMPTY_DRAFT, type Draft } from './draftRequest';
import { WorkbenchTabBar } from './WorkbenchTabBar';

const tab = (id: string, title: string, over: Partial<WorkbenchTab<Draft>> = {}): WorkbenchTab<Draft> => ({
  id,
  title,
  dirty: false,
  draft: EMPTY_DRAFT,
  ...over,
});

describe('WorkbenchTabBar', () => {
  it('supports keyboard tablist navigation, closing, adding, and overflow selection', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const onNew = vi.fn();
    render(
      <WorkbenchTabBar
        tabs={[
          tab('t1', 'List items', { dirty: true }),
          tab('t2', 'Create order', { draft: { ...EMPTY_DRAFT, method: 'POST' }, changedElsewhere: true }),
        ]}
        activeId="t1"
        onSelect={onSelect}
        onClose={onClose}
        onNew={onNew}
      />,
    );

    const first = screen.getByRole('tab', { name: /List items/ });
    expect(first).toHaveAttribute('aria-selected', 'true');
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(onSelect).toHaveBeenCalledWith('t2');

    await user.click(screen.getByRole('button', { name: 'Close Create order' }));
    expect(onClose).toHaveBeenCalledWith('t2');

    await user.click(screen.getByRole('button', { name: 'New tab' }));
    expect(onNew).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'All open tabs' }));
    await user.click(screen.getByRole('menuitem', { name: /Create order/ }));
    expect(onSelect).toHaveBeenLastCalledWith('t2');
  });
});
