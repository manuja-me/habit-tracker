# Zenith Design System

## Design Read

> Reading this as: daily habit-tracking web app for personal routine and focus management, in a quiet editorial paper-and-ink style, dial ENERGY 1 / RHYTHM 2 / MOTION 1.

## Direction

- Product: Personal habit tracker, daily planner, and project ledger for building routines and breaking unwanted habits.
- Use: Checked multiple times a day on phone (one thumb) and desktop; requires instant scannability, calm contrast, and zero clutter.
- Character: Quiet, tactile, editorial.
- The bright spot: Today's completion ledger (botanical green checkmarks and terracotta active marker) and the consistency heatmap; all chrome stays quiet.
- Signature: Archival paper surface with fine hairline ledger rules, Newsreader serif dates/headers, and crisp tabular numerals (IBM Plex Mono only for dates/counters/shortcuts).

## Dial

- ENERGY 1: Calm archival paper surfaces, generous negative space, single active accent.
- RHYTHM 2: Fine hairline ledger rules separate rows cleanly with subtle alternating rhythm between header serif and body sans.
- MOTION 1: Short state transitions (120ms to 180ms) on focus, hover, progress `scaleX` transform, and dialog entry; full `prefers-reduced-motion` reset.

## Color Tokens

### Light (`[data-theme="light"]`, alias `gruvbox-light`)

| Token                | Value                                                 | Role                                                        |
| -------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| `--bg-main`          | `#F5F2EB`                                             | Archival paper canvas                                       |
| `--bg-card`          | `#FAF8F4`                                             | Elevated ledger sheet and dialogs                           |
| `--bg-subtle`        | `#EAE5DB`                                             | Secondary fills, tracks, hover wash                         |
| `--bg-input`         | `#FFFFFF`                                             | Form input surface                                          |
| `--border-main`      | `#CFC7B8`                                             | Primary hairline rule                                       |
| `--border-subtle`    | `#E2DCD0`                                             | Inner row divider                                           |
| `--border-strong`    | `#7C7468`                                             | Focus/hover border (4.12:1 on main, 4.35:1 on card)         |
| `--text-main`        | `#1C1917`                                             | Primary ink (15.64:1 on main, 16.49:1 on card)              |
| `--text-sub`         | `#4A453F`                                             | Secondary ink (8.48:1 on main, 8.94:1 on card)              |
| `--text-muted`       | `#5A534A`                                             | Metadata and placeholders (6.78:1 on main, 7.14:1 on card)  |
| `--accent`           | `#A83B24`                                             | Terracotta active marker (5.66:1 on main, 5.97:1 on card)   |
| `--accent-hover`     | `#8B2E1B`                                             | Hover fill (7.91:1 with `--accent-fg`)                      |
| `--accent-fg`        | `#FAF8F4`                                             | Text on accent fill (5.97:1 on `--accent`)                  |
| `--accent-soft`      | `rgba(168,59,36,0.10)`                                | Soft active tint                                            |
| `--accent-border`    | `rgba(168,59,36,0.38)`                                | Soft active border                                          |
| `--positive`         | `#2A5C43`                                             | Botanical green completion (6.93:1 on main, 7.30:1 on card) |
| `--positive-fg`      | `#FAF8F4`                                             | Text on positive fill (7.30:1)                              |
| `--destructive`      | `#9E2A2B`                                             | Destructive actions (6.66:1 on main, 7.02:1 on card)        |
| `--destructive-fg`   | `#FAF8F4`                                             | Text on destructive fill (7.02:1)                           |
| `--heatmap-0` to `4` | `#EAE5DB`, `#C8DDD0`, `#8CB89F`, `#4E8B6C`, `#2A5C43` | Consistency ramp                                            |

### Dark (`:root`, `[data-theme="dark"]`, aliases `gruvbox-dark`, `oled`)

| Token                | Value                                                 | Role                                                        |
| -------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| `--bg-main`          | `#161513`                                             | Warm charcoal canvas                                        |
| `--bg-card`          | `#1F1D1A`                                             | Elevated sheet and dialogs                                  |
| `--bg-subtle`        | `#2A2723`                                             | Secondary fills, tracks, hover wash                         |
| `--bg-input`         | `#12110F`                                             | Form input surface                                          |
| `--border-main`      | `#3A352E`                                             | Primary hairline rule                                       |
| `--border-subtle`    | `#2B2722`                                             | Inner row divider                                           |
| `--border-strong`    | `#7A7266`                                             | Focus/hover border (3.85:1 on main, 3.54:1 on card)         |
| `--text-main`        | `#F3EFE6`                                             | Primary ink (15.90:1 on main, 14.65:1 on card)              |
| `--text-sub`         | `#CBC4B8`                                             | Secondary ink (10.54:1 on main, 9.71:1 on card)             |
| `--text-muted`       | `#ABA396`                                             | Metadata and placeholders (7.31:1 on main, 6.73:1 on card)  |
| `--accent`           | `#E07456`                                             | Terracotta active marker (5.91:1 on main, 5.45:1 on card)   |
| `--accent-hover`     | `#EA8B70`                                             | Hover fill (7.32:1 with `--accent-fg`)                      |
| `--accent-fg`        | `#161513`                                             | Text on accent fill (5.91:1 on `--accent`)                  |
| `--accent-soft`      | `rgba(224,116,86,0.14)`                               | Soft active tint                                            |
| `--accent-border`    | `rgba(224,116,86,0.42)`                               | Soft active border                                          |
| `--positive`         | `#6BB88F`                                             | Botanical green completion (7.71:1 on main, 7.11:1 on card) |
| `--positive-fg`      | `#161513`                                             | Text on positive fill (7.71:1)                              |
| `--destructive`      | `#EC7878`                                             | Destructive actions (6.54:1 on main, 6.02:1 on card)        |
| `--destructive-fg`   | `#161513`                                             | Text on destructive fill (6.54:1)                           |
| `--heatmap-0` to `4` | `#2A2723`, `#244032`, `#35634B`, `#4D8F6C`, `#6BB88F` | Consistency ramp                                            |

## Optional User Accents (`data-accent`)

All accent swatches pass WCAG AA (>= 4.5:1) against `--bg-main`, `--bg-card`, `--bg-subtle`, and `--accent-fg` in both modes (verified with `contrast-check.py`, 82/82 passing).

| Accent                 | Legacy Alias    | Light Hex (Hover)     | Dark Hex (Hover)      | Light Ratio (main/card/subtle/fg) | Dark Ratio (main/card/subtle/fg) |
| ---------------------- | --------------- | --------------------- | --------------------- | --------------------------------- | -------------------------------- |
| `terracotta` (default) | `orange`        | `#A83B24` (`#8B2E1B`) | `#E07456` (`#EA8B70`) | 5.66 / 5.97 / 5.04 / 5.97         | 5.91 / 5.45 / 4.81 / 5.91        |
| `forest`               | `green`, `aqua` | `#2A5C43` (`#1F4633`) | `#6BB88F` (`#82C6A1`) | 6.93 / 7.30 / 6.17 / 7.30         | 7.71 / 7.11 / 6.28 / 7.71        |
| `ochre`                | `yellow`        | `#8A5A10` (`#6F470B`) | `#D8A84E` (`#E2BA6A`) | 5.29 / 5.58 / 4.71 / 5.58         | 8.37 / 7.71 / 6.82 / 8.37        |
| `slate`                | `blue`          | `#2F566B` (`#224050`) | `#7AA9C2` (`#92BBD1`) | 7.05 / 7.43 / 6.28 / 7.43         | 7.20 / 6.63 / 5.86 / 7.20        |
| `plum`                 | none            | `#6E3B5B` (`#572C47`) | `#C98CB0` (`#D7A3C2`) | 7.70 / 8.12 / 6.86 / 8.12         | 6.83 / 6.29 / 5.56 / 6.83        |

## Typography

| Role            | Family                                | Variable                                | Use                                          |
| --------------- | ------------------------------------- | --------------------------------------- | -------------------------------------------- |
| Editorial serif | `Newsreader` (variable, `opsz` axis)  | `--font-newsreader` -> `--font-serif`   | Dates, page headers, dialog titles           |
| Interface sans  | `IBM Plex Sans` (variable)            | `--font-ibm-plex-sans` -> `--font-sans` | Habit names, body copy, controls, labels     |
| Tabular mono    | `IBM Plex Mono` (`400`, `500`, `600`) | `--font-ibm-plex-mono` -> `--font-mono` | Dates, counters, streaks, keyboard shortcuts |

- All numeric counters use `tabular-nums` so rows never jitter when values change.
- Avoid `uppercase tracking-widest`; prefer sentence case and clear typographic weight/scale.

## Radius, Borders, and Elevation

- `--radius-sm: 4px`: compact badges, heatmap cells, tiny chips.
- `--radius-md: 8px`: buttons, inputs, segmented controls, close buttons.
- `--radius-lg: 12px`: dialogs, mobile bottom sheets, primary sheets.
- Flat elevation on page surfaces: hairline rules (`--border-main`, `--border-subtle`) separate sections instead of stacked drop shadows.
- Only dialogs (`ModalShell`) carry `--shadow-dialog`.

## Key Components

- `ModalShell`: accessible dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, optional `aria-describedby`), Escape and backdrop dismiss, focus trap with restore on close, nested-safe body scroll lock, mobile bottom sheet with safe-area padding, 44x44 close control.
- Wordmark (`Zenith`): typographic-only brand mark set in Newsreader serif (`font-serif font-semibold tracking-[-0.02em]`), no icon image.
- `Progress`: accessible `role="progressbar"` with rounded pill track, tabular percentage label, compositor-only `scaleX` transform transition (no `transition-all`).

## R-31 Design Decisions

- Archival paper light surface (`#F5F2EB`) with warm charcoal dark mode (`#161513`): reduces glare across frequent daily check-ins while preserving calm ink contrast.
- Respect `prefers-color-scheme` with inline init script instead of forced dark: prevents flash of wrong theme and follows user environment.
- Distinct Next.js font variable names (`--font-newsreader`, `--font-ibm-plex-sans`, `--font-ibm-plex-mono`) mapped inside `@theme inline`: avoids Tailwind v4 CSS variable self-cycles.
- Newsreader serif paired with IBM Plex Sans and limited IBM Plex Mono: separates calm temporal headers from scannable task text and aligned counters.
- Replace global `border-radius: 0px !important` with 4px/8px/12px scale: softens tactile targets while keeping crisp ledger rules.
- Reserve `--shadow-dialog` exclusively for `ModalShell`: prevents visual heaviness and keeps flat paper hierarchy intact.
- Remove `#FF3B30` override hacks in `globals.css`: keeps accent switching deterministic and WCAG verified across all five palettes.
- Use `transition-transform` (`scaleX`) and targeted property transitions instead of `transition-all`: prevents layout thrash and honors `prefers-reduced-motion`.
