// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, ThemeToggle, useTheme } from './theme.jsx';

function Probe() {
  const { theme, resolvedTheme } = useTheme();
  return <span data-testid="probe">{`${theme}/${resolvedTheme}`}</span>;
}

function mockSystemDark(dark) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: dark,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

describe('theme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.head.innerHTML = '<meta name="theme-color" content="#F7FAF4">';
    mockSystemDark(false);
  });
  afterEach(() => cleanup());

  it('defaults to system and resolves light when the OS is light', () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByTestId('probe').textContent).toBe('system/light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('resolves dark from the OS under system', () => {
    mockSystemDark(true);
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByTestId('probe').textContent).toBe('system/dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('toggle cycles system -> light -> dark and persists the choice', () => {
    render(
      <ThemeProvider><Probe /><ThemeToggle /></ThemeProvider>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByTestId('probe').textContent).toBe('light/light');
    expect(window.localStorage.getItem('evride-theme')).toBe('light');

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByTestId('probe').textContent).toBe('dark/dark');
    expect(window.localStorage.getItem('evride-theme')).toBe('dark');
  });

  it('reads a stored explicit theme on mount', () => {
    window.localStorage.setItem('evride-theme', 'dark');
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByTestId('probe').textContent).toBe('dark/dark');
  });
});
