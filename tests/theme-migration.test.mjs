import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { themeInitScript } from '../src/lib/theme-init.ts';

function runThemeInit({ storage = {}, prefersDark = false } = {}) {
  const attrs = new Map();
  const sandbox = {
    localStorage: {
      getItem: (key) => (Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null),
    },
    window: {
      matchMedia: (query) => ({
        matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      }),
    },
    document: {
      documentElement: {
        setAttribute: (name, value) => {
          attrs.set(name, value);
        },
      },
    },
  };

  vm.runInNewContext(themeInitScript, sandbox);
  return {
    theme: attrs.get('data-theme'),
    accent: attrs.get('data-accent'),
  };
}

test('themeInitScript normalizes legacy localStorage theme and accent values to canonical attributes', () => {
  const cases = [
    {
      name: 'legacy gruvbox-light + orange',
      storage: { zenith_theme_v2: 'gruvbox-light', zenith_accent_v1: 'orange' },
      expected: { theme: 'light', accent: 'terracotta' },
    },
    {
      name: 'legacy gruvbox-dark + green',
      storage: { zenith_theme_v2: 'gruvbox-dark', zenith_accent_v1: 'green' },
      expected: { theme: 'dark', accent: 'forest' },
    },
    {
      name: 'legacy oled + aqua',
      storage: { zenith_theme_v2: 'oled', zenith_accent_v1: 'aqua' },
      expected: { theme: 'dark', accent: 'forest' },
    },
    {
      name: 'legacy zenith_theme_v1 + yellow',
      storage: { zenith_theme_v1: 'gruvbox-dark', zenith_accent_v1: 'yellow' },
      expected: { theme: 'dark', accent: 'ochre' },
    },
    {
      name: 'legacy blue accent',
      storage: { zenith_theme_v2: 'light', zenith_accent_v1: 'blue' },
      expected: { theme: 'light', accent: 'slate' },
    },
    {
      name: 'canonical dark + plum',
      storage: { zenith_theme_v2: 'dark', zenith_accent_v1: 'plum' },
      expected: { theme: 'dark', accent: 'plum' },
    },
    {
      name: 'system dark fallback + default accent',
      storage: {},
      prefersDark: true,
      expected: { theme: 'dark', accent: 'terracotta' },
    },
    {
      name: 'system light fallback + unknown accent',
      storage: { zenith_accent_v1: 'unknown' },
      prefersDark: false,
      expected: { theme: 'light', accent: 'terracotta' },
    },
  ];

  for (const tc of cases) {
    const result = runThemeInit({ storage: tc.storage, prefersDark: tc.prefersDark });
    assert.deepEqual(result, tc.expected, tc.name);
  }
});

test('globals.css contains only canonical theme and accent selectors', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');

  const forbiddenSelectors = [
    "[data-theme='gruvbox-dark']",
    "[data-theme='gruvbox-light']",
    "[data-theme='oled']",
    "[data-accent='orange']",
    "[data-accent='green']",
    "[data-accent='aqua']",
    "[data-accent='yellow']",
    "[data-accent='blue']",
  ];

  for (const selector of forbiddenSelectors) {
    assert.equal(css.includes(selector), false, `Unexpected legacy selector found: ${selector}`);
  }

  const requiredSelectors = [
    "[data-theme='dark']",
    "[data-theme='light']",
    ':root:not([data-theme])',
    "[data-accent='terracotta']",
    "[data-accent='forest']",
    "[data-accent='ochre']",
    "[data-accent='slate']",
    "[data-accent='plum']",
  ];

  for (const selector of requiredSelectors) {
    assert.equal(css.includes(selector), true, `Missing canonical selector: ${selector}`);
  }
});

test('globals.css excludes removed unused CSS tokens and utility selectors', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');

  const removedTokensAndSelectors = [
    '--border-hover',
    '--heatmap-empty',
    '.border-hover:hover',
    '.text-muted-custom',
  ];

  for (const entry of removedTokensAndSelectors) {
    assert.equal(css.includes(entry), false, `Unexpected unused CSS entry found: ${entry}`);
  }
});
