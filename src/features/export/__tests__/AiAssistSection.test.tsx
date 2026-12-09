import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AiAvailability, AiProvider } from '../../../ai/types';
import { setAiProvider, useAiStore } from '../../../store/useAiStore';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { AiAssistSection } from '../AiAssistSection';

const session = { id: 's1', targetLabel: 'Shop', entryRoute: '/' } as RecordingSession;
const actions = [{ id: 'a1', step: 1, kind: 'click', label: 'Click on "Pay" button', elementType: 'button' }] as ActionItem[];

function provider(availability: AiAvailability): AiProvider {
  return {
    availability: async () => availability,
    prepare: async () => {},
    generateJson: async ({ schema }) =>
      'labels' in (schema.properties as object)
        ? { labels: [{ n: 1, label: 'Pay for the order' }] }
        : { title: 'Pay For An Order', summary: 'Pays for the order from the cart.', tags: ['Checkout', 'payments'] },
  };
}

beforeEach(() => useAiStore.setState({ availability: 'checking', status: 'idle', task: null, progress: 0, error: null, labels: {}, summary: null }));

describe('AiAssistSection', () => {
  it('shows a message and no buttons when the browser has no on-device AI', async () => {
    setAiProvider(provider('unsupported'));
    render(<AiAssistSection session={session} actions={actions} checkpoints={[]} />);
    expect(await screen.findByText(/not available in this browser/i)).toBeInTheDocument();
    expect(screen.queryByTestId('ai-generate-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-summary-btn')).not.toBeInTheDocument();
  });

  it('generates names and lets the user go back to recorded names', async () => {
    setAiProvider(provider('available'));
    render(<AiAssistSection session={session} actions={actions} checkpoints={[]} />);
    await userEvent.click(await screen.findByTestId('ai-generate-btn'));
    await waitFor(() => expect(screen.getByTestId('ai-applied')).toHaveTextContent('1 step name polished'));
    expect(useAiStore.getState().labels.a1?.label).toBe('Pay for the order');
    await userEvent.click(screen.getByText('Use recorded names'));
    expect(screen.queryByTestId('ai-applied')).not.toBeInTheDocument();
  });

  it('suggests an editable title, summary and tags, and can remove them', async () => {
    setAiProvider(provider('available'));
    render(<AiAssistSection session={session} actions={actions} checkpoints={[]} />);
    await userEvent.click(await screen.findByTestId('ai-summary-btn'));
    const title = await screen.findByTestId('ai-summary-title');
    expect(title).toHaveValue('Pay For An Order');
    expect(screen.getByTestId('ai-summary-tags')).toHaveValue('checkout, payments');

    await userEvent.clear(title);
    await userEvent.type(title, 'Checkout happy path');
    expect(useAiStore.getState().summary?.value.title).toBe('Checkout happy path');

    await userEvent.click(screen.getByText(/Remove title/));
    expect(screen.queryByTestId('ai-summary')).not.toBeInTheDocument();
  });

  it('shows an error when the model output is unusable', async () => {
    setAiProvider({ ...provider('available'), generateJson: async () => ({ title: '', summary: '', tags: [] }) });
    render(<AiAssistSection session={session} actions={actions} checkpoints={[]} />);
    await userEvent.click(await screen.findByTestId('ai-summary-btn'));
    expect(await screen.findByTestId('ai-error')).toHaveTextContent(/unusable summary/i);
  });
});
