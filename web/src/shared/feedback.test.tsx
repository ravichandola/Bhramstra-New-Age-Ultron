import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider, TOAST_MS, useFeedback } from './feedback';

function Trigger() {
  const { toast } = useFeedback();
  return (
    <>
      <button onClick={() => toast('Saved')}>ok</button>
      <button onClick={() => toast('Could not save', 'error')}>fail</button>
    </>
  );
}

function setup() {
  render(
    <FeedbackProvider>
      <Trigger />
    </FeedbackProvider>,
  );
}

describe('toasts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps the live region mounted, and uses status for success and alert for errors', () => {
    setup();
    expect(document.querySelector('.toast-stack')).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(screen.getByText('ok'));
    fireEvent.click(screen.getByText('fail'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  });

  it('lets a success go after 3.6 s and an error after 10 s', () => {
    setup();
    fireEvent.click(screen.getByText('ok'));
    fireEvent.click(screen.getByText('fail'));
    act(() => void vi.advanceTimersByTime(TOAST_MS.success));
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Could not save')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(TOAST_MS.error - TOAST_MS.success));
    expect(screen.queryByText('Could not save')).toBeNull();
  });

  it('dismisses with the Dismiss button', () => {
    setup();
    fireEvent.click(screen.getByText('fail'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Could not save')).toBeNull();
  });

  it('pauses while hovered or focused and restarts when left', () => {
    setup();
    fireEvent.click(screen.getByText('ok'));
    const toast = screen.getByRole('status');
    fireEvent.mouseEnter(toast);
    act(() => void vi.advanceTimersByTime(60000));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => void vi.advanceTimersByTime(TOAST_MS.success));
    expect(screen.queryByText('Saved')).toBeNull();

    fireEvent.click(screen.getByText('ok'));
    const again = screen.getByRole('status');
    fireEvent.focus(again);
    act(() => void vi.advanceTimersByTime(60000));
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });
});
