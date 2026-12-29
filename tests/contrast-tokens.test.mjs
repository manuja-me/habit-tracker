import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const GLOBALS_CSS = readFileSync(resolve(ROOT, 'src/app/globals.css'), 'utf8');

function extractBlock(css, selectorPattern) {
  const match = css.match(selectorPattern);
  assert.ok(match, `Expected CSS block matching ${selectorPattern}`);
  const vars = {};
  for (const [, name, value] of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

function parseColor(raw) {
  const hexMatch = raw.match(/^#([0-9a-f]{6})$/i);
  if (hexMatch) {
    const hex = hexMatch[1];
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgbaMatch = raw.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i
  );
  if (rgbaMatch) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1,
    };
  }
  throw new Error(`Unsupported color format: ${raw}`);
}

function compositeOver(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('globals.css border-control, border-strong, and text/accent tokens pass WCAG 2.2 AA across themes and accents', () => {
  const darkBase = extractBlock(GLOBALS_CSS, /:root,\s*\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/);
  const lightFallback = extractBlock(
    GLOBALS_CSS,
    /@media\s*\(prefers-color-scheme:\s*light\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([\s\S]*?)\n\s*\}\s*\n\}/
  );
  const lightBase = extractBlock(GLOBALS_CSS, /\n\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);

  // Light fallback and explicit [data-theme='light'] must stay in parity for all border/color tokens
  for (const key of [
    '--border-main',
    '--border-control',
    '--border-strong',
    '--border-hover',
    '--accent',
    '--accent-hover',
    '--accent-soft',
    '--destructive',
    '--destructive-soft',
  ]) {
    assert.equal(
      lightFallback[key],
      lightBase[key],
      `Light fallback mismatch for ${key}: ${lightFallback[key]} !== ${lightBase[key]}`
    );
  }

  const accents = ['terracotta', 'forest', 'ochre', 'slate', 'plum'];
  const surfaces = ['--bg-main', '--bg-card', '--bg-subtle', '--bg-input'];

  const themeSets = [
    { name: 'dark', vars: darkBase, minControlBorder: 3.13 },
    { name: 'light', vars: lightBase, minControlBorder: 3.67 },
  ];

  for (const { name: themeName, vars: base, minControlBorder } of themeSets) {
    // 1. SC 1.4.11 Non-text contrast (>= 3.0:1) for --border-control and --border-strong
    for (const borderToken of ['--border-control', '--border-strong', '--border-hover']) {
      const borderColor = parseColor(base[borderToken]);
      for (const surface of surfaces) {
        const ratio = contrastRatio(borderColor, parseColor(base[surface]));
        assert.ok(
          ratio >= 3.0,
          `${themeName} ${borderToken} on ${surface} = ${ratio.toFixed(2)}:1 (< 3.0:1)`
        );
        if (borderToken === '--border-control') {
          assert.ok(
            ratio >= minControlBorder - 0.01,
            `${themeName} ${borderToken} on ${surface} = ${ratio.toFixed(2)}:1 (< ${minControlBorder}:1)`
          );
        }
      }
    }

    // 2. SC 1.4.3 Contrast (Minimum) (>= 4.5:1) for text tokens on every surface
    for (const textToken of ['--text-main', '--text-sub', '--text-muted']) {
      const textColor = parseColor(base[textToken]);
      for (const surface of surfaces) {
        const ratio = contrastRatio(textColor, parseColor(base[surface]));
        assert.ok(
          ratio >= 4.5,
          `${themeName} ${textToken} on ${surface} = ${ratio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }

    // 3. Semantic positive/destructive on solid and soft surfaces
    for (const sem of ['positive', 'destructive']) {
      const fg = parseColor(base[`--${sem}`]);
      const onFg = parseColor(base[`--${sem}-fg`]);
      const soft = parseColor(base[`--${sem}-soft`]);
      assert.ok(contrastRatio(onFg, fg) >= 4.5, `${themeName} --${sem}-fg on --${sem} < 4.5:1`);
      for (const surface of surfaces) {
        const surfaceColor = parseColor(base[surface]);
        const solidRatio = contrastRatio(fg, surfaceColor);
        const softRatio = contrastRatio(fg, compositeOver(soft, surfaceColor));
        assert.ok(
          solidRatio >= 4.5,
          `${themeName} --${sem} on ${surface} = ${solidRatio.toFixed(2)}:1 (< 4.5:1)`
        );
        assert.ok(
          softRatio >= 4.5,
          `${themeName} --${sem} on --${sem}-soft/${surface} = ${softRatio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }

    // 4. All five accents on solid, hover, and soft alpha-composited surfaces
    for (const accentName of accents) {
      const accentVars =
        themeName === 'dark'
          ? extractBlock(
              GLOBALS_CSS,
              new RegExp(`\\n\\[data-accent='${accentName}'\\]\\s*\\{([\\s\\S]*?)\\n\\}`)
            )
          : extractBlock(
              GLOBALS_CSS,
              new RegExp(
                `\\n\\[data-theme='light'\\]\\[data-accent='${accentName}'\\]\\s*\\{([\\s\\S]*?)\\n\\}`
              )
            );

      const accent = parseColor(accentVars['--accent']);
      const accentHover = parseColor(accentVars['--accent-hover']);
      const accentFg = parseColor(accentVars['--accent-fg']);
      const accentSoft = parseColor(accentVars['--accent-soft']);

      assert.ok(
        contrastRatio(accentFg, accent) >= 4.5,
        `${themeName}/${accentName} --accent-fg on --accent < 4.5:1`
      );
      assert.ok(
        contrastRatio(accentFg, accentHover) >= 4.5,
        `${themeName}/${accentName} --accent-fg on --accent-hover < 4.5:1`
      );

      for (const surface of surfaces) {
        const surfaceColor = parseColor(base[surface]);
        const solidRatio = contrastRatio(accent, surfaceColor);
        const softRatio = contrastRatio(accent, compositeOver(accentSoft, surfaceColor));
        assert.ok(
          solidRatio >= 4.5,
          `${themeName}/${accentName} --accent on ${surface} = ${solidRatio.toFixed(2)}:1 (< 4.5:1)`
        );
        assert.ok(
          softRatio >= 4.5,
          `${themeName}/${accentName} --accent on --accent-soft/${surface} = ${softRatio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }
  }
});

test('shared control classes, Progress track, and decorative cards follow the two-token border contract', () => {
  // Placeholder opacity must be 1
  assert.match(
    GLOBALS_CSS,
    /\.placeholder-muted-custom::placeholder,\s*\.input-editorial::placeholder\s*\{[^}]*opacity:\s*1;/
  );

  // Shared controls bind to --border-control at rest and --border-strong on hover
  assert.match(
    GLOBALS_CSS,
    /\.btn-secondary\s*\{[^}]*border:\s*1px solid var\(--border-control\);/
  );
  assert.match(
    GLOBALS_CSS,
    /\.btn-secondary:hover:not\(:disabled\)\s*\{[^}]*border-color:\s*var\(--border-strong\);/
  );
  assert.match(
    GLOBALS_CSS,
    /\.input-editorial\s*\{[^}]*border:\s*1px solid var\(--border-control\);/
  );
  assert.match(
    GLOBALS_CSS,
    /\.input-editorial:hover:not\(:disabled\)\s*\{[^}]*border-color:\s*var\(--border-strong\);/
  );
  assert.match(GLOBALS_CSS, /\.btn-icon\s*\{[^}]*border:\s*1px solid var\(--border-control\);/);
  assert.match(
    GLOBALS_CSS,
    /\.btn-icon:hover:not\(:disabled\)\s*\{[^}]*border-color:\s*var\(--border-strong\);/
  );

  // Header and AuthCard bordered icon buttons use .btn-icon
  const headerSrc = readFileSync(resolve(ROOT, 'src/components/Header.tsx'), 'utf8');
  const authCardSrc = readFileSync(resolve(ROOT, 'src/components/AuthCard.tsx'), 'utf8');
  const progressSrc = readFileSync(resolve(ROOT, 'src/components/ui/progress.tsx'), 'utf8');
  const analyticsSrc = readFileSync(resolve(ROOT, 'src/components/AnalyticsView.tsx'), 'utf8');
  const modalShellSrc = readFileSync(resolve(ROOT, 'src/components/ui/ModalShell.tsx'), 'utf8');

  assert.equal((headerSrc.match(/className="btn-icon"/g) || []).length, 2);
  assert.match(authCardSrc, /className="btn-icon"/);

  // Progress track renders a 1px border-control boundary
  assert.match(progressSrc, /role="progressbar"[\s\S]*?border border-control bg-subtle/);

  // Decorative cards retain border-main
  assert.match(authCardSrc, /bg-card border border-main rounded-\[12px\]/);
  assert.match(analyticsSrc, /bg-card border border-main rounded-\[12px\]/);
  assert.match(modalShellSrc, /bg-card text-main border border-main/);
});
