import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RecordingLimitBanner } from '../RecordingLimitBanner';

describe('RecordingLimitBanner', () => {
  it('says nothing below 80 percent', () => {
    const { container } = render(<RecordingLimitBanner items={1599} onSplit={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('warns at 80 percent of 2,000 steps and offers Split here', async () => {
    const onSplit = vi.fn();
    render(<RecordingLimitBanner items={1600} onSplit={onSplit} />);
    expect(screen.getByRole('status')).toHaveTextContent('Long recording: 1,600 of 2,000 steps');
    await userEvent.setup().click(screen.getByTestId('split-here-btn'));
    expect(onSplit).toHaveBeenCalledTimes(1);
  });

  it('uses the lower step cap of an older companion, and tells the tester to update it', () => {
    render(<RecordingLimitBanner items={400} maxSteps={500} companionOutdated onSplit={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Long recording: 400 of 500 steps');
    expect(screen.getByRole('status')).toHaveTextContent('Update the companion to run long test cases');
  });

  it('says it is too long once past the cap', () => {
    render(<RecordingLimitBanner items={2100} onSplit={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Too long to run as one test: 2,100 of 2,000 steps');
  });

  it('disables Split here while the recorder is busy', () => {
    render(<RecordingLimitBanner items={1700} disabled onSplit={() => {}} />);
    expect(screen.getByTestId('split-here-btn')).toBeDisabled();
  });
});
