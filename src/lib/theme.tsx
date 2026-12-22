'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
export type AccentId = 'terracotta' | 'forest' | 'ochre' | 'slate' | 'plum';
/** @deprecated Use AccentId instead. Kept for backward compatibility. */
export type GruvboxAccent = AccentId;

type LegacyTheme = 'gruvbox-light' | 'gruvbox-dark' | 'oled';
type LegacyAccent = 'orange' | 'aqua' | 'yellow' | 'green' | 'blue';

interface ThemeContextType {
  theme: Theme;
  accent: AccentId;
  setTheme: (theme: Theme | LegacyTheme) => void;
  setAccent: (accent: AccentId | LegacyAccent) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  accent: 'terracotta',
  setTheme: () => {},
  setAccent: () => {},
  toggleTheme: () => {},
});

const THEME_KEY = 'zenith_theme_v2';
const ACCENT_KEY = 'zenith_accent_v1';

function normalizeTheme(raw: string | null | undefined): Theme | null {
  if (raw === 'light' || raw === 'gruvbox-light') return 'light';
  if (raw === 'dark' || raw === 'gruvbox-dark' || raw === 'oled') return 'dark';
  return null;
}

function normalizeAccent(raw: string | null | undefined): AccentId {
  switch (raw) {
    case 'forest':
    case 'green':
    case 'aqua':
      return 'forest';
    case 'ochre':
    case 'yellow':
      return 'ochre';
    case 'slate':
    case 'blue':
      return 'slate';
    case 'plum':
      return 'plum';
    case 'terracotta':
    case 'orange':
    default:
      return 'terracotta';
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === 'undefined') return 'light';
    try {
      const saved =
        normalizeTheme(localStorage.getItem(THEME_KEY)) ??
        normalizeTheme(localStorage.getItem('zenith_theme_v1'));
      if (saved) return saved;
      const attr = normalizeTheme(document.documentElement.getAttribute('data-theme'));
      if (attr) return attr;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [accent, setAccentState] = useState<AccentId>(() => {
    if (typeof window === 'undefined') return 'terracotta';
    try {
      return normalizeAccent(localStorage.getItem(ACCENT_KEY));
    } catch {
      return 'terracotta';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-accent', accent);
  }, [theme, accent]);

  const setTheme = (newTheme: Theme | LegacyTheme) => {
    const resolved = normalizeTheme(newTheme) ?? 'light';
    setThemeState(resolved);
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.setAttribute('data-theme', resolved);
    void root.offsetHeight;
    requestAnimationFrame(() => {
      root.classList.remove('theme-switching');
    });
    try {
      localStorage.setItem(THEME_KEY, resolved);
    } catch (e) {
      console.warn('Could not save theme to localStorage', e);
    }
  };

  const setAccent = (newAccent: AccentId | LegacyAccent) => {
    const resolved = normalizeAccent(newAccent);
    setAccentState(resolved);
    document.documentElement.setAttribute('data-accent', resolved);
    try {
      localStorage.setItem(ACCENT_KEY, resolved);
    } catch (e) {
      console.warn('Could not save accent to localStorage', e);
    }
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <ThemeContext.Provider value={{ theme, accent, setTheme, setAccent, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
