'use client';

import React from 'react';
import { ModalShell } from './ui/ModalShell';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  enableSingleKeyShortcuts?: boolean;
}

const SHORTCUTS: { keys: string[]; desc: string }[] = [
  { keys: ['j', '↓'], desc: 'Focus next habit in Today view' },
  { keys: ['k', '↑'], desc: 'Focus previous habit in Today view' },
  { keys: ['Alt+↑', 'Alt+↓'], desc: 'Reorder focused habit in Today view' },
  { keys: ['Space', 'x'], desc: 'Check or uncheck focused habit' },
  { keys: ['+', '-'], desc: 'Step numeric habit counter' },
  { keys: ['n'], desc: 'Create a new habit' },
  { keys: ['s', ','], desc: 'Open settings' },
  { keys: ['t'], desc: 'Jump to today' },
  { keys: ['1-6'], desc: 'Switch tabs (Today, Week, Planner, Projects, Heatmap, Stats)' },
  { keys: ['?'], desc: 'Open keyboard shortcuts' },
  { keys: ['Ctrl+Z', 'Cmd+Z'], desc: 'Undo last habit action' },
  { keys: ['Esc'], desc: 'Close active dialog' },
];

export function ShortcutsModal({
  isOpen,
  onClose,
  enableSingleKeyShortcuts = true,
}: ShortcutsModalProps) {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title="Keyboard shortcuts"
      description={
        enableSingleKeyShortcuts
          ? 'Disabled while typing inside inputs, textareas, or selects. Esc always closes active dialogs.'
          : 'Single-key shortcuts are currently turned off in Settings. Arrow navigation, Alt+↑ / Alt+↓ reordering inside the habit list, Ctrl+Z / Cmd+Z undo, and Esc to close dialogs remain active.'
      }
      footer={
        <button type="button" onClick={onClose} className="btn-secondary min-h-[44px]">
          Close
        </button>
      }
    >
      <dl className="divide-y divide-(--border-subtle) border-y border-subtle">
        {SHORTCUTS.map((shortcut) => (
          <div key={shortcut.desc} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-sm text-sub">{shortcut.desc}</dt>
            <dd className="flex shrink-0 items-center gap-1">
              {shortcut.keys.map((keyLabel, idx) => (
                <React.Fragment key={keyLabel}>
                  {idx > 0 ? (
                    <span className="text-xs text-muted" aria-hidden="true">
                      /
                    </span>
                  ) : null}
                  <kbd className="inline-flex min-w-[28px] items-center justify-center rounded-[4px] border border-main bg-subtle px-2 py-1 font-mono text-[11px] font-medium text-main">
                    {keyLabel}
                  </kbd>
                </React.Fragment>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </ModalShell>
  );
}
