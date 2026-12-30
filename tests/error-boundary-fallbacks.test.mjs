import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ReactDOM from 'react-dom';

function loadErrorBoundaryComponent() {
  const cache = new Map();
  const rootDir = dirname(fileURLToPath(import.meta.url));
  const entryPath = resolve(rootDir, '../src/components/ErrorBoundary.tsx');

  function loadModule(filePath) {
    if (cache.has(filePath)) return cache.get(filePath).exports;
    const source = readFileSync(filePath, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: filePath,
    });
    const mod = { exports: {} };
    cache.set(filePath, mod);
    const fn = new Function('require', 'module', 'exports', transpiled.outputText);
    fn(
      (id) => {
        if (id === 'react') return { __esModule: true, default: React, ...React };
        if (id === 'react-dom') return { __esModule: true, default: ReactDOM, ...ReactDOM };
        if (id === 'lucide-react') {
          return {
            __esModule: true,
            X: (props) => React.createElement('svg', props),
          };
        }
        if (id.startsWith('.')) {
          const base = resolve(dirname(filePath), id);
          for (const candidate of [`${base}.tsx`, `${base}.ts`, base]) {
            if (existsSync(candidate)) {
              return loadModule(candidate);
            }
          }
        }
        throw new Error(`Unexpected import in ${filePath}: ${id}`);
      },
      mod,
      mod.exports
    );
    return mod.exports;
  }

  return loadModule(entryPath).ErrorBoundary;
}

const ErrorBoundary = loadErrorBoundaryComponent();

test('ErrorBoundary renders children normally when no error has been caught', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      ErrorBoundary,
      { title: 'Tab failed' },
      React.createElement('div', null, 'Healthy tab content')
    )
  );
  assert.ok(html.includes('Healthy tab content'));
  assert.equal(html.includes('Tab failed'), false);
});

test('ErrorBoundary derives error state, renders Zenith recovery UI without leaking stack traces, and supports reset and return actions', () => {
  const secretStack = 'SECRET_INTERNAL_STACK_TOKEN_991';
  const boom = new Error(secretStack);
  const derived = ErrorBoundary.getDerivedStateFromError(boom);
  assert.equal(derived.error, boom);

  let resetCalled = 0;
  let returnCalled = 0;
  let loggedError = null;

  const instance = new ErrorBoundary({
    children: React.createElement('div', null, 'Recovered content'),
    title: 'Analytics unavailable',
    description: 'Your habits are safe.',
    returnLabel: 'Back to Today',
    onReset: () => {
      resetCalled += 1;
    },
    onReturn: () => {
      returnCalled += 1;
    },
    onError: (err) => {
      loggedError = err;
    },
  });

  // Simulate React error lifecycle
  instance.state = derived;
  instance.componentDidCatch(boom, { componentStack: '\n at AnalyticsView' });
  assert.equal(loggedError, boom);

  const fallbackHtml = renderToStaticMarkup(instance.render());
  assert.ok(fallbackHtml.includes('role="alert"'));
  assert.ok(fallbackHtml.includes('Analytics unavailable'));
  assert.ok(fallbackHtml.includes('Try again'));
  assert.ok(fallbackHtml.includes('Back to Today'));
  assert.equal(
    fallbackHtml.includes(secretStack),
    false,
    'fallback UI must not leak raw error messages or stack traces'
  );

  // Simulate clicking Try again
  let updatedState = null;
  instance.setState = (next) => {
    updatedState = next;
    instance.state = { ...instance.state, ...next };
  };
  instance.handleReset();
  assert.deepEqual(updatedState, { error: null });
  assert.equal(resetCalled, 1);

  const recoveredHtml = renderToStaticMarkup(instance.render());
  assert.ok(recoveredHtml.includes('Recovered content'));

  // Simulate modal variant + return action
  const modalInstance = new ErrorBoundary({
    children: React.createElement('div', null, 'Modal body'),
    variant: 'modal',
    title: 'Settings failed',
    returnLabel: 'Close',
    onReturn: () => {
      returnCalled += 1;
    },
  });
  modalInstance.state = { error: boom };
  modalInstance.setState = (next) => {
    modalInstance.state = { ...modalInstance.state, ...next };
  };
  const modalHtml = renderToStaticMarkup(modalInstance.render());
  assert.ok(modalHtml.includes('role="alertdialog"'));
  assert.ok(modalHtml.includes('Close'));

  modalInstance.handleReturn();
  assert.equal(modalInstance.state.error, null);
  assert.equal(returnCalled, 1);
});

test('App Router fallback files exist and HabitTrackerClient wraps tab panels (keyed on activeTab) and dynamic modals in ErrorBoundary', () => {
  const requiredFiles = [
    '../src/app/(app)/loading.tsx',
    '../src/app/(app)/error.tsx',
    '../src/app/(auth)/error.tsx',
    '../src/app/global-error.tsx',
    '../src/app/not-found.tsx',
    '../public/offline.html',
  ];

  for (const relPath of requiredFiles) {
    assert.equal(existsSync(new URL(relPath, import.meta.url)), true, `${relPath} must exist`);
  }

  const loadingSource = readFileSync(
    new URL('../src/app/(app)/loading.tsx', import.meta.url),
    'utf8'
  );
  assert.ok(loadingSource.includes('LoadingScreen'), '(app)/loading.tsx must reuse LoadingScreen');

  const globalErrorSource = readFileSync(
    new URL('../src/app/global-error.tsx', import.meta.url),
    'utf8'
  );
  assert.ok(globalErrorSource.includes('<html'), 'global-error.tsx must render <html>');
  assert.ok(globalErrorSource.includes('<body'), 'global-error.tsx must render <body>');
  assert.equal(
    globalErrorSource.includes('<script'),
    false,
    'global-error.tsx must not include inline <script> tags that violate strict CSP'
  );

  const clientSource = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  assert.match(
    clientSource,
    /<ErrorBoundary[\s\S]*?key=\{activeTab\}/,
    'HabitTrackerClient.tsx must key the tab ErrorBoundary on activeTab'
  );
  assert.ok(
    clientSource.includes('variant="modal"'),
    'HabitTrackerClient.tsx must wrap dynamic modals in modal-variant ErrorBoundary'
  );
});

test('public/offline.html has zero inline scripts or event handlers and uses Zenith light/dark theme tokens', () => {
  const offlineHtml = readFileSync(new URL('../public/offline.html', import.meta.url), 'utf8');

  assert.equal(/<script\b/i.test(offlineHtml), false, 'offline.html must not contain <script>');
  assert.equal(
    /\bon[a-z]+\s*=/i.test(offlineHtml),
    false,
    'offline.html must not contain inline event handlers'
  );
  assert.ok(offlineHtml.includes('#161513'), 'offline.html must use Zenith dark canvas token');
  assert.ok(offlineHtml.includes('#f5f2eb'), 'offline.html must use Zenith light canvas token');
  assert.ok(offlineHtml.includes('prefers-color-scheme: light'));
  assert.ok(offlineHtml.includes('href="/"'), 'offline.html must include a retry link to /');
});
