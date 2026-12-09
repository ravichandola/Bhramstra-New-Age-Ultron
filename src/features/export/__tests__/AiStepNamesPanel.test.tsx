import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AiAvailability, AiProvider } from '../../../ai/types';
import { setAiProvider, useAiLabelStore } from '../../../store/useAiLabelStore';
import { AiStepNamesPanel } from '../AiStepNamesPanel';

const actions = [{ id: 'a1', step: 1, kind: 'click' as const, label: 'Click on "Pay" button', elementType: 'button' }];

function provider(availability: AiAvailability): AiProvider {
  return {
    availability: async () => availability,
    prepare: async () => {},
    generateJson: async () => ({ labels: [{ n: 1, label: 'Pay for the order' }] }),
  };
}

beforeEach(() => useAiLabelStore.setState({ availability: 'checking', status: 'idle', progress: 0, error: null, labels: {} }));

describe('AiStepNamesPanel', () => {
  it('shows a message and no button when the browser has no on-device AI', async () => {
    setAiProvider(provider('unsupported'));
    render(<AiStepNamesPanel actions={actions} />);
    expect(await screen.findByText(/not available in this browser/i)).toBeInTheDocument();
    expect(screen.queryByTestId('ai-generate-btn')).not.toBeInTheDocument();
  });

  it('generates names and lets the user go back to recorded names', async () => {
    setAiProvider(provider('available'));
    render(<AiStepNamesPanel actions={actions} />);
    await userEvent.click(await screen.findByTestId('ai-generate-btn'));
    await waitFor(() => expect(screen.getByTestId('ai-applied')).toHaveTextContent('1 step name polished'));
    expect(useAiLabelStore.getState().labels.a1?.label).toBe('Pay for the order');
    await userEvent.click(screen.getByText('Use recorded names'));
    expect(screen.queryByTestId('ai-applied')).not.toBeInTheDocument();
  });
});
