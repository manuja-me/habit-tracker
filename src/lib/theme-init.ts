import { createHash } from 'node:crypto';

export const themeInitScript = `
(function() {
  try {
    var t = localStorage.getItem('zenith_theme_v2') || localStorage.getItem('zenith_theme_v1');
    var theme;
    if (t === 'light' || t === 'gruvbox-light') theme = 'light';
    else if (t === 'dark' || t === 'gruvbox-dark' || t === 'oled') theme = 'dark';
    else theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);

    var a = localStorage.getItem('zenith_accent_v1');
    var map = {
      terracotta: 'terracotta', orange: 'terracotta',
      forest: 'forest', green: 'forest', aqua: 'forest',
      ochre: 'ochre', yellow: 'ochre',
      slate: 'slate', blue: 'slate',
      plum: 'plum'
    };
    document.documentElement.setAttribute('data-accent', map[a] || 'terracotta');
  } catch (e) {}
})();
`;

export function computeScriptSha256(scriptContent: string): string {
  const digest = createHash('sha256').update(scriptContent, 'utf8').digest('base64');
  return `'sha256-${digest}'`;
}

export const THEME_INIT_SCRIPT_HASH = computeScriptSha256(themeInitScript);
