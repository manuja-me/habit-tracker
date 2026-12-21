# Zenith Design Chart

## Design Read

> Reading this as: daily habit-tracking web app for personal routine and focus management, in a quiet editorial paper-and-ink style, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

## 5-Line Direction

1. Product: Personal habit tracker, daily planner, and project ledger for building routines and breaking unwanted habits.
2. Use: Checked multiple times a day on phone (one thumb) and desktop; requires instant scannability, calm contrast, and zero clutter.
3. Character: Quiet, tactile, editorial.
4. The bright spot: Today's completion ledger (botanical green checkmarks and terracotta active marker) and the consistency heatmap; all chrome stays quiet.
5. Signature: Archival paper surface with fine hairline ledger rules, Newsreader serif dates/headers, and crisp tabular numerals (IBM Plex Mono only for dates/counters/shortcuts).

## Dial

- ENERGY: `1`
- RHYTHM: `2`
- MOTION: `1`

## Verified Contrast Summary

- Tool: `python3 /home/user/.gemini/config/skills/antislop-human/contrast-check.py`
- Result: `82/82` text and accent pairings passed WCAG AA (`>= 4.5:1`).
- Non-text `--border-strong` UI contrast: light `4.12:1` on `--bg-main`, `4.35:1` on `--bg-card`; dark `3.85:1` on `--bg-main`, `3.54:1` on `--bg-card` (all `>= 3.0:1`).
- Light base ink: `--text-main` `15.64:1` (main) / `16.49:1` (card), `--text-sub` `8.48:1` / `8.94:1`, `--text-muted` `6.78:1` / `7.14:1`.
- Dark base ink: `--text-main` `15.90:1` (main) / `14.65:1` (card), `--text-sub` `10.54:1` / `9.71:1`, `--text-muted` `7.31:1` / `6.73:1`.
- Default `terracotta` accent: light `#A83B24` (`5.66:1` main, `5.97:1` card, `5.04:1` subtle, `5.97:1` fg); dark `#E07456` (`5.91:1` main, `5.45:1` card, `4.81:1` subtle, `5.91:1` fg).
- Optional accents (`forest`, `ochre`, `slate`, `plum`) all pass `>= 4.5:1` on main, card, subtle, and accent foreground in both themes.

## Typography & Radius Scale

- Serif: `Newsreader` (`--font-newsreader` -> `--font-serif`, `opsz` variable) for headers and dates.
- Sans: `IBM Plex Sans` (`--font-ibm-plex-sans` -> `--font-sans`, variable) for UI copy and controls.
- Mono: `IBM Plex Mono` (`--font-ibm-plex-mono` -> `--font-mono`, `400/500/600`) for dates, counters, and shortcuts.
- Radii: `--radius-sm: 4px`, `--radius-md: 8px`, `--radius-lg: 12px`.

## R-31 Reasons

- Foundation removes gruvbox/swiss buzzword styling and global `border-radius: 0px !important` so subsequent feature views share a coherent calm editorial system.
- Legacy aliases (`gruvbox-light`, `gruvbox-dark`, `oled`, `orange`, `aqua`, `yellow`, `green`, `blue`, `.text-muted-custom`, `.placeholder-muted-custom`) preserve runtime compatibility during staged component migration.
- `ModalShell` centralizes dialog accessibility (focus trap, restore, Escape, scroll lock, 44px close target, bottom-sheet mobile ergonomics) instead of duplicating ad-hoc overlays.
- `ZenithLogo` and `Progress` read semantic CSS variables so theme and accent switches remain visually consistent with zero hard-coded hex values.
- Inline theme init script in `layout.tsx` prevents first-paint flicker while honoring system preference as default.
