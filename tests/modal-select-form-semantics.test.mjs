import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/dynamic') {
      return {
        url: 'data:text/javascript,export default function dynamic() { return () => null; }',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export async function headers() { return new Headers(); } export async function cookies() { return { getAll: () => [], get: () => undefined, set: () => {} }; }',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.')) {
        for (const ext of ['.ts', '.tsx']) {
          if (!specifier.endsWith(ext)) {
            try {
              return nextResolve(`${specifier}${ext}`, context);
            } catch {
              // try next extension
            }
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/src/components/ui/ModalShell.tsx')) {
      return {
        format: 'module',
        source: `
import React from 'react';
export function useModalPortalContainer() { return null; }
export function ModalShell({ isOpen, title, description, children, footer }) {
  if (!isOpen) return null;
  return React.createElement(
    'div',
    { role: 'dialog', 'aria-modal': 'true' },
    React.createElement('h2', null, title),
    description ? React.createElement('p', null, description) : null,
    React.createElement('div', { 'data-modal-body': '' }, children),
    footer ? React.createElement('div', null, footer) : null
  );
}
`,
        shortCircuit: true,
      };
    }
    if (url.includes('/src/') && (url.endsWith('.tsx') || url.endsWith('.ts'))) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
        fileName: fileURLToPath(url),
      });
      return {
        format: 'module',
        source: transpiled.outputText,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { AbsenceCatchUpModal } = await import('../src/components/AbsenceCatchUpModal.tsx');
const { ShareStreakModal } = await import('../src/components/ShareStreakModal.tsx');
const { HabitModal } = await import('../src/components/HabitModal.tsx');

const ROOT = process.cwd();

test('ModalShell observes body overflow with ResizeObserver guard and conditionally applies region + tabIndex={0}', () => {
  const src = readFileSync(resolve(ROOT, 'src/components/ui/ModalShell.tsx'), 'utf8');

  assert.match(src, /typeof ResizeObserver !== 'undefined'/);
  assert.match(src, /bodyEl\.scrollHeight > bodyEl\.clientHeight/);
  assert.match(src, /role=\{isBodyScrollable \? 'region' : undefined\}/);
  assert.match(src, /aria-labelledby=\{isBodyScrollable \? titleId : undefined\}/);
  assert.match(src, /tabIndex=\{isBodyScrollable \? 0 : undefined\}/);
  assert.match(src, /focus-visible:outline/);
});

test('Select labels listbox from field label or <label htmlFor> fallback (never triggerId) and hides visual group header', () => {
  const src = readFileSync(resolve(ROOT, 'src/components/ui/Select.tsx'), 'utf8');

  assert.doesNotMatch(src, /aria-labelledby=\{ariaLabelledBy \?\? triggerId\}/);
  assert.match(src, /role="listbox"/);
  assert.match(src, /aria-labelledby=\{listboxAriaLabelledBy\}/);
  assert.match(src, /aria-label=\{listboxAriaLabel\}/);
  assert.match(src, /label\[for="\$\{escapedId\}"\]/);
  assert.match(
    src,
    /role="group" aria-label=\{item\.label\}[\s\S]*?<div[\s\S]*?aria-hidden="true"/
  );
});

test('HabitModal and ProjectsView wire label ids and aria-labelledby for every Select instance', () => {
  const habitModalSrc = readFileSync(resolve(ROOT, 'src/components/HabitModal.tsx'), 'utf8');
  const projectsSrc = readFileSync(resolve(ROOT, 'src/components/ProjectsView.tsx'), 'utf8');

  assert.match(habitModalSrc, /id="habit-replacement-label"/);
  assert.match(
    habitModalSrc,
    /<Select[\s\S]*?id="habit-replacement"[\s\S]*?aria-labelledby="habit-replacement-label"/
  );

  for (const fieldId of ['groupId', 'statusId', 'kindId', 'ownerId']) {
    assert.match(
      projectsSrc,
      new RegExp(`id=\\{\`\\$\\{${fieldId}\\}-label\`\\}[\\s\\S]*?htmlFor=\\{${fieldId}\\}`),
      `ProjectsView label for ${fieldId} must declare matching id`
    );
    assert.match(
      projectsSrc,
      new RegExp(
        `<Select[\\s\\S]*?id=\\{${fieldId}\\}[\\s\\S]*?aria-labelledby=\\{\`\\$\\{${fieldId}\\}-label\`\\}`
      ),
      `ProjectsView Select for ${fieldId} must pass aria-labelledby`
    );
  }
});

test('HabitModal renders Symbol <legend> as direct first child of <fieldset> without flex on <legend>', () => {
  const habitModalSrc = readFileSync(resolve(ROOT, 'src/components/HabitModal.tsx'), 'utf8');

  assert.match(
    habitModalSrc,
    /<fieldset className="space-y-2 border-t border-subtle pt-4">\s*<legend className="w-full text-xs font-medium text-sub">\s*<span className="flex w-full items-baseline justify-between gap-2">\s*<span>Symbol<\/span>\s*<span[\s\S]*?aria-hidden="true"[\s\S]*?>\s*\{icon\}\s*<\/span>\s*<\/span>\s*<\/legend>/
  );

  // SSR check when details are expanded (editing a quit habit with replacement options)
  const html = renderToStaticMarkup(
    React.createElement(HabitModal, {
      isOpen: true,
      onClose: () => {},
      onSave: () => {},
      editingHabit: {
        id: 'quit-1',
        title: 'No soda',
        description: 'Drink water instead',
        category: 'health',
        color: '#A83B24',
        icon: 'ShieldOff',
        type: 'boolean',
        nature: 'dont',
        target_value: 1,
        target_unit: '',
        frequency: 'daily',
        created_at: '2026-12-01T00:00:00Z',
        archived: false,
        sort_order: 0,
      },
      existingHabits: [
        {
          id: 'build-1',
          title: 'Drink water',
          description: '',
          category: 'health',
          color: '#A83B24',
          icon: 'Droplets',
          type: 'boolean',
          nature: 'do',
          target_value: 1,
          target_unit: '',
          frequency: 'daily',
          created_at: '2026-12-01T00:00:00Z',
          archived: false,
          sort_order: 1,
        },
      ],
    })
  );

  assert.match(html, /id="habit-replacement-label"[^>]*for="habit-replacement"/);
  assert.match(html, /id="habit-replacement"[^>]*aria-labelledby="habit-replacement-label"/);
});

test('AbsenceCatchUpModal renders semantic <h3> headings linked via aria-labelledby to each <section>', () => {
  const habits = [
    {
      id: 'h-quit',
      title: 'No late caffeine',
      description: '',
      category: 'health',
      color: '#A83B24',
      icon: 'ShieldOff',
      type: 'boolean',
      nature: 'dont',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      created_at: '2026-12-01T00:00:00Z',
      archived: false,
      sort_order: 0,
    },
    {
      id: 'h-build',
      title: 'Morning walk',
      description: '',
      category: 'fitness',
      color: '#A83B24',
      icon: 'Flame',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      created_at: '2026-12-01T00:00:00Z',
      archived: false,
      sort_order: 1,
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(AbsenceCatchUpModal, {
      isOpen: true,
      userId: 'user-1',
      absence: {
        wasAway: true,
        hoursAway: 48,
        previousVisitIso: '2026-12-27T08:00:00Z',
        missedDates: ['2026-12-28'],
      },
      habits,
      logs: {},
      onClose: () => {},
      onSaveLogs: () => {},
    })
  );

  // ModalShell h2 followed by section-linked h3 headings for Quit habits and Build habits
  assert.match(html, /<h2>Catch up on recent days<\/h2>/);
  const quitMatch = html.match(
    /<section[^>]*aria-labelledby="([^"]+)"[^>]*>[\s\S]*?<h3 id="\1"[^>]*>[\s\S]*?Quit habits[\s\S]*?<\/h3>/
  );
  assert.ok(quitMatch, 'Quit habits section must link <section aria-labelledby> to <h3>');

  const buildMatch = html.match(
    /<section[^>]*aria-labelledby="([^"]+)"[^>]*>[\s\S]*?<h3 id="\1"[^>]*>[\s\S]*?Build habits[\s\S]*?<\/h3>/
  );
  assert.ok(buildMatch, 'Build habits section must link <section aria-labelledby> to <h3>');
});

test('ShareStreakModal pairs color with non-color icons/shapes and Build/Quit labels in DOM and canvas', () => {
  const src = readFileSync(resolve(ROOT, 'src/components/ShareStreakModal.tsx'), 'utf8');

  // Canvas draws distinct shapes (arc for build, diamond path for quit) and text labels
  assert.match(src, /ctx\.arc\(/);
  assert.match(src, /ctx\.fillText\(isQuit \? 'Quit' : 'Build'/);

  // DOM renders PlusCircle / ShieldOff icons and visible Build / Quit badges
  const habits = [
    {
      id: 'h-build',
      title: 'Read 20 pages',
      description: '',
      category: 'learning',
      color: '#A83B24',
      icon: 'BookOpen',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      created_at: '2026-12-01T00:00:00Z',
      archived: false,
      sort_order: 0,
    },
    {
      id: 'h-quit',
      title: 'No doomscrolling',
      description: '',
      category: 'mindfulness',
      color: '#A83B24',
      icon: 'ShieldOff',
      type: 'boolean',
      nature: 'dont',
      target_value: 1,
      target_unit: '',
      frequency: 'daily',
      created_at: '2026-12-01T00:00:00Z',
      archived: false,
      sort_order: 1,
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(ShareStreakModal, {
      isOpen: true,
      onClose: () => {},
      habits,
      logs: {},
    })
  );

  assert.match(html, /lucide-circle-plus|lucide-plus-circle/);
  assert.match(html, /lucide-shield-off/);
  assert.match(html, />Build<\/span>/);
  assert.match(html, />Quit<\/span>/);
});
