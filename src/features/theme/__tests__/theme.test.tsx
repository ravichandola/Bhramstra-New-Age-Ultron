import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandLogo } from '../../header/BrandLogo';
import { ThemeToggleButton } from '../ThemeToggleButton';
import { getNextTheme } from '../themeConfig';
import { useThemeStore } from '../useThemeStore';

describe('theme cycling and persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    useThemeStore.setState({ theme: 'dark', logoVariant: 'amber', hydrated: false });
  });

  it('cycles theme order Dark -> Light -> Reading -> Matrix mode -> Dark', () => {
    expect(getNextTheme('dark')).toBe('light');
    expect(getNextTheme('light')).toBe('reading');
    expect(getNextTheme('reading')).toBe('matrix');
    expect(getNextTheme('matrix')).toBe('dark');
  });

  it('cycles through all 4 themes via header button and updates data-theme and chrome.storage.local', async () => {
    const storeMap: Record<string, unknown> = {};
    const setSpy = vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(storeMap, items);
    });
    const getSpy = vi.fn(async (key: string) => ({ [key]: storeMap[key] }));

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: getSpy,
          set: setSpy,
          remove: vi.fn(),
        },
      },
    });

    const user = userEvent.setup();
    render(
      <>
        <BrandLogo />
        <ThemeToggleButton />
      </>
    );

    const button = screen.getByTestId('theme-toggle');
    const logo = screen.getByTestId('brand-logo');
    expect(button).toHaveTextContent('Dark');
    expect(logo).toHaveAttribute('data-logo-variant', 'amber');
    expect(useThemeStore.getState().logoVariant).toBe('amber');

    await user.click(button);
    expect(button).toHaveTextContent('Light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(logo).toHaveAttribute('data-logo-variant', 'cobalt');
    expect(useThemeStore.getState().logoVariant).toBe('cobalt');

    await user.click(button);
    expect(button).toHaveTextContent('Reading');
    expect(document.documentElement.getAttribute('data-theme')).toBe('reading');
    expect(logo).toHaveAttribute('data-logo-variant', 'cobalt');

    await user.click(button);
    expect(button).toHaveTextContent('Matrix mode');
    expect(document.documentElement.getAttribute('data-theme')).toBe('matrix');
    expect(logo).toHaveAttribute('data-logo-variant', 'amber');

    await user.click(button);
    expect(button).toHaveTextContent('Dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(logo).toHaveAttribute('data-logo-variant', 'amber');

    expect(setSpy).toHaveBeenCalledWith({ 'bhramastra:theme': 'matrix' });

    // Verify hydration from chrome.storage.local
    storeMap['bhramastra:theme'] = 'reading';
    await useThemeStore.getState().hydrateTheme();
    expect(useThemeStore.getState().theme).toBe('reading');
    expect(document.documentElement.getAttribute('data-theme')).toBe('reading');

    vi.unstubAllGlobals();
  });
});
describe('ThemeToggleButton', () => {
  it('shows only its icon below 500 px, and keeps its name for assistive technology', () => {
    render(<ThemeToggleButton />);
    const button = screen.getByTestId('theme-toggle');
    expect(button).toHaveAccessibleName(/^Theme: .+\. Switch to /);
    expect(button.querySelector('span')!.className).toContain('max-[500px]:hidden');
  });
});
