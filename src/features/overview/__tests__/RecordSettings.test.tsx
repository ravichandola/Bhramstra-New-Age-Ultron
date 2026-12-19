import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORDER_PREFS_KEY } from '../../../shared/recorderPrefs';
import { RecordSettings } from '../RecordSettings';

let stored: Record<string, unknown>;
let listeners: Array<(changes: Record<string, { newValue?: unknown }>, area: string) => void>;

beforeEach(() => {
  stored = {};
  listeners = [];
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: async () => stored, set: vi.fn(async (v: Record<string, unknown>) => { Object.assign(stored, v); }) },
      onChanged: { addListener: (l: never) => listeners.push(l), removeListener: (l: never) => listeners.splice(listeners.indexOf(l), 1) },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('RecordSettings', () => {
  it('is on by default and saves a switch-off', async () => {
    render(<RecordSettings />);
    const sw = screen.getByTestId('pref-unsure-clicks');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveAccessibleName('Record clicks with no visible effect');
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await waitFor(() => expect(stored[RECORDER_PREFS_KEY]).toEqual({ recordUnsureClicks: false }));
  });

  it('shows a stored off value and follows a change made elsewhere', async () => {
    stored[RECORDER_PREFS_KEY] = { recordUnsureClicks: false };
    render(<RecordSettings />);
    await waitFor(() => expect(screen.getByTestId('pref-unsure-clicks')).toHaveAttribute('aria-checked', 'false'));
    act(() => listeners[0]!({ [RECORDER_PREFS_KEY]: { newValue: { recordUnsureClicks: true } } }, 'local'));
    expect(screen.getByTestId('pref-unsure-clicks')).toHaveAttribute('aria-checked', 'true');
  });

  it('has a second switch that is on by default and saves without touching the first', async () => {
    render(<RecordSettings />);
    const sw = screen.getByTestId('pref-other-sites');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).toHaveAccessibleName('Keep recording when the tab goes to another site');
    fireEvent.click(screen.getByTestId('pref-unsure-clicks'));
    await waitFor(() => expect(stored[RECORDER_PREFS_KEY]).toEqual({ recordUnsureClicks: false }));
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await waitFor(() => expect(stored[RECORDER_PREFS_KEY]).toEqual({ recordUnsureClicks: false, recordOtherSites: false }));
  });
});
