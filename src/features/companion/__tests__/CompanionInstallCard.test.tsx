import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CompanionInstallCard, CONNECT_CHECK_MS, installScriptUrl } from '../CompanionInstallCard';

describe('CompanionInstallCard', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the command and keeps checking until it is taken down', () => {
    vi.useFakeTimers();
    const onCheck = vi.fn();
    const view = render(<CompanionInstallCard command="curl -fsSL https://x.test/install.sh | sh" onCheck={onCheck} />);
    expect(screen.getByTestId('companion-install-hint').textContent).toContain('Terminal');
    expect(screen.getByTestId('companion-install-hint').textContent).toContain('install.sh');

    vi.advanceTimersByTime(CONNECT_CHECK_MS * 2);
    expect(onCheck).toHaveBeenCalledTimes(2);
    view.unmount();
    vi.advanceTimersByTime(CONNECT_CHECK_MS);
    expect(onCheck).toHaveBeenCalledTimes(2);
  });
});

describe('CompanionInstallCard explanation', () => {
  it('says what is installed and links the script', () => {
    render(<CompanionInstallCard command="curl -fsSL https://x.test/r/install.sh | sh -s -- abc" onCheck={vi.fn()} />);
    expect(screen.getByTestId('companion-install-explain')).toHaveTextContent('installs the Bhramastra companion');
    expect(screen.getByRole('link', { name: 'Read the script first' })).toHaveAttribute('href', 'https://x.test/r/install.sh');
  });

  it('finds the PowerShell script too, and omits the link when there is none', () => {
    expect(installScriptUrl("$env:BHRAMASTRA_EXTENSION_ID='abc'; irm https://x.test/r/install.ps1 | iex")).toBe('https://x.test/r/install.ps1');
    expect(installScriptUrl('echo hi')).toBeNull();
  });
});
