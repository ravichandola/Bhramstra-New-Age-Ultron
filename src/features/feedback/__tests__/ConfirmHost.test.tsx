import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmAction, notify, useFeedbackStore } from '../../../shared/confirm';
import { ConfirmHost } from '../ConfirmHost';

const UNDONE = /cannot be undone/i;

describe('ConfirmHost', () => {
  beforeEach(() => useFeedbackStore.setState({ request: null, toasts: [] }));
  afterEach(() => vi.useRealTimers());

  const ask = async (options: Partial<Parameters<typeof confirmAction>[0]>) => {
    render(<ConfirmHost />);
    act(() => void confirmAction({ title: 'T', description: 'D', ...options }));
    await screen.findByTestId('confirm-dialog');
  };

  it('says it cannot be undone for a danger confirm', async () => {
    await ask({});
    expect(screen.getByText(UNDONE)).toBeInTheDocument();
  });

  it('does not say it for a warning confirm', async () => {
    await ask({ tone: 'warning' });
    expect(screen.queryByText(UNDONE)).not.toBeInTheDocument();
  });

  it('lets a caller replace or hide the note', async () => {
    await ask({ note: 'Custom note' });
    expect(screen.getByText('Custom note')).toBeInTheDocument();
    expect(screen.queryByText(UNDONE)).not.toBeInTheDocument();
  });

  it('hides the note with false', async () => {
    await ask({ note: false });
    expect(screen.queryByText(UNDONE)).not.toBeInTheDocument();
  });

  it('keeps the live region mounted while empty, and puts toasts inside it', () => {
    render(<ConfirmHost />);
    const region = screen.getByTestId('toast-region');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
    act(() => notify('Saved'));
    act(() => notify('Broke', 'error'));
    expect(region).toContainElement(screen.getByRole('status'));
    expect(region).toContainElement(screen.getByRole('alert'));
    expect(screen.getByTestId('toast-region')).toBe(region);
  });

  it('gives the Dismiss button a 32 px target', () => {
    render(<ConfirmHost />);
    act(() => notify('Saved', 'success'));
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('size-8');
  });

  it('holds a toast while hovered or focused, then lets it go', () => {
    vi.useFakeTimers();
    render(<ConfirmHost />);
    act(() => notify('Saved'));
    const toast = screen.getByTestId('toast');
    fireEvent.mouseEnter(toast);
    act(() => void vi.advanceTimersByTime(20000));
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => void vi.advanceTimersByTime(3600));
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();

    act(() => notify('Again'));
    const again = screen.getByTestId('toast');
    fireEvent.focus(again);
    act(() => void vi.advanceTimersByTime(20000));
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    fireEvent.blur(again);
    act(() => void vi.advanceTimersByTime(3600));
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });
});

describe('ToastItem hover and focus together', () => {
  it('stays paused when the pointer leaves while focus is inside', () => {
    vi.useFakeTimers();
    useFeedbackStore.setState({ request: null, toasts: [] });
    render(<ConfirmHost />);
    act(() => notify('Saved'));
    const toast = screen.getByTestId('toast');
    fireEvent.mouseEnter(toast);
    fireEvent.focus(toast);
    fireEvent.mouseLeave(toast);
    act(() => void vi.advanceTimersByTime(20000));
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    vi.useRealTimers();
  });
});
