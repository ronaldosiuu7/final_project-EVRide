import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons.jsx';

export const THEME_STORAGE_KEY = 'evride-theme';
const THEMES = ['light', 'dark', 'system'];
const NEXT_THEME = { light: 'dark', dark: 'system', system: 'light' };
const NEXT_LABEL = { light: 'Chuyển sang giao diện tối', dark: 'Chuyển sang giao diện hệ thống', system: 'Chuyển sang giao diện sáng' };
const META_COLORS = { light: '#F7FAF4', dark: '#0B0F12' };

const ThemeContext = createContext(null);

function systemPrefersDark() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredTheme() {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return THEMES.includes(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

function resolveTheme(theme) {
  return theme === 'system' ? (systemPrefersDark() ? 'dark' : 'light') : theme;
}

function applyResolvedTheme(resolvedTheme) {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  root.style.colorScheme = resolvedTheme;
  const meta = document.querySelector('meta[name="theme-color"]:not([media])')
    || document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', META_COLORS[resolvedTheme]);
}

export function ThemeProvider({ children }) {
  // The inline pre-paint script in index.html already resolved the theme into
  // data-theme; initialise from storage so hydration never flashes the other way.
  const [theme, setThemeState] = useState(() => (typeof window === 'undefined' ? 'system' : readStoredTheme()));
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const transitionTimerRef = useRef(undefined);

  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => applyResolvedTheme(resolvedTheme), [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => setSystemDark(event.matches);
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  const setTheme = useCallback((next) => {
    if (!THEMES.includes(next)) return;
    setThemeState(next);
    try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* private mode: state still flips */ }
    // Enable the short colour transition only for an explicit toggle, so the
    // first paint and OS-driven flips never repaint the whole page animatedly.
    const root = document.documentElement;
    root.classList.add('theme-ready');
    window.clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = window.setTimeout(() => root.classList.remove('theme-ready'), 260);
  }, []);

  const toggle = useCallback(() => setTheme(NEXT_THEME[theme]), [setTheme, theme]);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme, toggle }),
    [theme, resolvedTheme, setTheme, toggle],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

export function ThemeToggle({ className = '' }) {
  const { theme, toggle } = useTheme();
  const iconName = theme === 'dark' ? 'moon' : theme === 'system' ? 'monitor' : 'sun';
  return (
    <button
      type="button"
      className={`btn btn-icon btn-ghost theme-toggle ${className}`.trim()}
      onClick={toggle}
      aria-label={NEXT_LABEL[theme]}
      title={NEXT_LABEL[theme]}
    >
      <Icon name={iconName} size={19} />
    </button>
  );
}
