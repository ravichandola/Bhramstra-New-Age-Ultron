import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAiProvider, useAiStore } from '../../../store/useAiStore';
import { useTestDataStore } from '../../../store/useTestDataStore';
import { detectTestData } from '../../../testdata/plan';
import { TestDataSection } from '../TestDataSection';

const actions: any[] = [
  { id: 'a1', kind: 'input', elementType: 'text box', label: 'Enter "ravi@example.com" in "Email" text box', result: '', inputValue: 'ravi@example.com' },
  { id: 'a2', kind: 'input', elementType: 'text box', label: 'Enter "4111 1111 1111 1111" in "Card" text box', result: '', inputValue: '4111 1111 1111 1111' },
];

beforeEach(() => {
  useAiStore.setState({ availability: 'checking', status: 'idle', task: null, progress: 0, error: null, variableNames: {} });
  useTestDataStore.setState({ enabled: true });
  setAiProvider({ availability: async () => 'unsupported', prepare: async () => {}, generateJson: async () => ({}) });
});

describe('TestDataSection', () => {
  it('lists detected variables, marks secrets and toggles parameterization', async () => {
    const view = { detected: detectTestData(actions), active: detectTestData(actions), enabled: true };
    render(<TestDataSection testData={view} />);
    expect(screen.getByTestId('test-data-email')).toHaveTextContent('email');
    expect(screen.getByTestId('test-data-card')).toHaveTextContent('secret · TEST_CARD');
    await userEvent.click(screen.getByTestId('test-data-toggle'));
    expect(useTestDataStore.getState().enabled).toBe(false);
  });

  it('says so when nothing sensitive was typed', () => {
    render(<TestDataSection testData={{ detected: [], active: [], enabled: true }} />);
    expect(screen.getByTestId('test-data-empty')).toBeInTheDocument();
  });

  it('offers AI naming only when the model is usable, and stores the suggested names', async () => {
    setAiProvider({ availability: async () => 'available', prepare: async () => {}, generateJson: async () => ({ names: [{ n: 1, name: 'loginEmail' }] }) });
    const detected = detectTestData(actions);
    render(<TestDataSection testData={{ detected, active: detected, enabled: true }} />);
    await userEvent.click(await screen.findByTestId('ai-names-btn'));
    await waitFor(() => expect(useAiStore.getState().variableNames).toEqual({ [detected[0]!.key]: 'loginEmail' }));
  });
});
