import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '../../../store/useSessionStore';
import { ThemeToggleButton } from '../../theme/ThemeToggleButton';
import { PanelHeader } from '../PanelHeader';

const withStatus = (status: 'recording' | 'paused' | 'stopped' | null) =>
  useSessionStore.setState({ activeTab: 'overview', session: status ? ({ id: 's', status } as never) : null });

describe('PanelHeader on a narrow panel', () => {
  beforeEach(() => withStatus(null));

  it('keeps the wordmark when idle', () => {
    render(<PanelHeader />);
    expect(screen.getByTestId('brand-wordmark').className).not.toContain('max-[440px]:hidden');
  });

  it.each(['recording', 'paused'] as const)('gives the room to the status pill while %s: the logo stands for the name', (status) => {
    withStatus(status);
    render(<PanelHeader />);
    expect(screen.getByTestId('brand-wordmark').className).toContain('max-[440px]:hidden');
    expect(screen.getByTestId('status-pill')).toBeInTheDocument();
    expect(screen.getByTestId('brand-logo')).toHaveAccessibleName('Bhramastra logo');
  });
});

describe('ThemeToggleButton', () => {
  it('shows only its icon below 480 px, and keeps its name for assistive technology', () => {
    render(<ThemeToggleButton />);
    const button = screen.getByTestId('theme-toggle');
    expect(button).toHaveAccessibleName(/^Theme: .+\. Switch to /);
    expect(button.querySelector('span')!.className).toContain('max-[480px]:hidden');
  });
});
