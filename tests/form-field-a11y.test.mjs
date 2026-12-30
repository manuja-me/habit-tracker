import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const mapped = resolve(ROOT, 'src', specifier.slice(2));
      for (const ext of ['.tsx', '.ts', '']) {
        try {
          return nextResolve(`${mapped}${ext}`, context);
        } catch {
          // try next extension
        }
      }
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
    if (url.includes('/src/') && (url.endsWith('.tsx') || url.endsWith('.ts'))) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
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

const { FormField, buildDescribedBy } = await import('../src/components/ui/FormField.tsx');
const { AuthAlert, EmailField, PasswordField } = await import('../src/components/AuthCard.tsx');

test('buildDescribedBy orders error before hint before caller IDs and deduplicates', () => {
  assert.equal(buildDescribedBy('field', {}), undefined);
  assert.equal(buildDescribedBy('field', { error: '   ', hint: '' }), undefined);
  assert.equal(buildDescribedBy('field', { hint: '8+ characters' }), 'field-hint');
  assert.equal(buildDescribedBy('field', { error: 'Required' }), 'field-error');
  assert.equal(
    buildDescribedBy('field', { error: 'Too short', hint: '8+ characters' }),
    'field-error field-hint'
  );
  assert.equal(
    buildDescribedBy('field', {
      error: 'Too short',
      hint: '8+ characters',
      describedBy: 'extra-note field-hint another-id',
    }),
    'field-error field-hint extra-note another-id'
  );
});

test('FormField omits aria-invalid when valid and renders hint association', () => {
  const validHtml = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'display-name',
      label: 'Display name',
      type: 'text',
      value: 'Alex',
      onChange: () => {},
    })
  );

  assert.match(validHtml, /<label for="display-name"/);
  assert.match(validHtml, /id="display-name"/);
  assert.doesNotMatch(validHtml, /aria-invalid/);
  assert.doesNotMatch(validHtml, /aria-describedby/);
  assert.doesNotMatch(validHtml, /display-name-error/);

  const hintBelowHtml = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'settings-new-password',
      label: 'New password',
      hint: 'At least 8 characters.',
      hintPlacement: 'below',
      type: 'password',
      value: '',
      onChange: () => {},
    })
  );

  assert.match(hintBelowHtml, /aria-describedby="settings-new-password-hint"/);
  assert.match(
    hintBelowHtml,
    /<p id="settings-new-password-hint"[^>]*>At least 8 characters\.<\/p>/
  );
  assert.doesNotMatch(hintBelowHtml, /aria-invalid/);
});

test('FormField sets aria-invalid="true" and priority-ordered aria-describedby without role="alert" on inline errors', () => {
  const html = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'register-password',
      label: 'Password',
      hint: '8+ characters',
      error: 'Password must be at least 8 characters.',
      'aria-describedby': 'custom-help',
      type: 'password',
      value: 'short',
      onChange: () => {},
    })
  );

  assert.match(html, /aria-invalid="true"/);
  assert.match(
    html,
    /aria-describedby="register-password-error register-password-hint custom-help"/
  );
  assert.match(
    html,
    /<p id="register-password-error"[^>]*>Password must be at least 8 characters\.<\/p>/
  );
  assert.doesNotMatch(html, /role="alert"/);
  assert.doesNotMatch(html, /aria-live=/);
});

test('EmailField and PasswordField inherit FormField error and hint association', () => {
  const emailHtml = renderToStaticMarkup(
    React.createElement(EmailField, {
      id: 'login-email',
      value: 'bad-email',
      onChange: () => {},
      error: 'Please enter a valid email address.',
    })
  );

  assert.match(emailHtml, /id="login-email"/);
  assert.match(emailHtml, /aria-invalid="true"/);
  assert.match(emailHtml, /aria-describedby="login-email-error"/);
  assert.match(emailHtml, /id="login-email-error"/);

  const passwordHtml = renderToStaticMarkup(
    React.createElement(PasswordField, {
      id: 'register-password',
      label: 'Password',
      value: '123',
      onChange: () => {},
      autoComplete: 'new-password',
      hint: '8+ characters',
      error: 'Password must be at least 8 characters.',
    })
  );

  assert.match(passwordHtml, /id="register-password"/);
  assert.match(passwordHtml, /aria-invalid="true"/);
  assert.match(passwordHtml, /aria-describedby="register-password-error register-password-hint"/);
  assert.match(passwordHtml, /id="register-password-hint"/);
  assert.match(passwordHtml, /id="register-password-error"/);
  assert.match(passwordHtml, /aria-label="Show password"/);

  const validPasswordHtml = renderToStaticMarkup(
    React.createElement(PasswordField, {
      id: 'login-password',
      label: 'Password',
      value: 'secret123',
      onChange: () => {},
      autoComplete: 'current-password',
    })
  );
  assert.doesNotMatch(validPasswordHtml, /aria-invalid/);
});

test('AuthAlert supports optional id prop and preserves assertive alert semantics for errors', () => {
  const errorAlertHtml = renderToStaticMarkup(
    React.createElement(
      AuthAlert,
      { id: 'login-form-error', variant: 'error' },
      'Invalid email or password.'
    )
  );
  assert.match(errorAlertHtml, /id="login-form-error"/);
  assert.match(errorAlertHtml, /role="alert"/);
  assert.match(errorAlertHtml, /aria-live="assertive"/);

  const successAlertHtml = renderToStaticMarkup(
    React.createElement(AuthAlert, { variant: 'success' }, 'Updated.')
  );
  assert.match(successAlertHtml, /role="status"/);
  assert.match(successAlertHtml, /aria-live="polite"/);
});

test('globals.css defines destructive border and focus-visible outline for invalid editorial inputs', () => {
  const css = readFileSync(resolve(ROOT, 'src/app/globals.css'), 'utf8');
  assert.match(
    css,
    /\.input-editorial\[aria-invalid='true'\]\s*\{[^}]*border-color:\s*var\(--destructive\);/
  );
  assert.match(
    css,
    /\.input-editorial\[aria-invalid='true'\]:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--destructive\);[^}]*border-color:\s*var\(--destructive\);/
  );
});

test('all five forms wire field-level errors, focus management, and SettingsModal password hint', () => {
  const loginSrc = readFileSync(resolve(ROOT, 'src/app/(auth)/login/page.tsx'), 'utf8');
  assert.match(loginSrc, /id="login-form-error"/);
  assert.match(loginSrc, /emailInputRef\.current\?\.focus\(\)/);
  assert.match(loginSrc, /passwordInputRef\.current\?\.focus\(\)/);

  const registerSrc = readFileSync(resolve(ROOT, 'src/app/(auth)/register/page.tsx'), 'utf8');
  assert.match(registerSrc, /<FormField[\s\S]*?id="register-name"/);
  assert.match(registerSrc, /id="register-form-error"/);
  assert.match(registerSrc, /displayNameInputRef\.current\?\.focus\(\)/);
  assert.match(registerSrc, /confirmPasswordInputRef\.current\?\.focus\(\)/);

  const forgotSrc = readFileSync(resolve(ROOT, 'src/app/(auth)/forgot-password/page.tsx'), 'utf8');
  assert.match(forgotSrc, /id="forgot-password-form-error"/);
  assert.match(forgotSrc, /emailInputRef\.current\?\.focus\(\)/);

  const resetSrc = readFileSync(resolve(ROOT, 'src/app/(auth)/reset-password/page.tsx'), 'utf8');
  assert.match(resetSrc, /id="reset-password-form-error"/);
  assert.match(resetSrc, /newPasswordInputRef\.current\?\.focus\(\)/);
  assert.match(resetSrc, /confirmPasswordInputRef\.current\?\.focus\(\)/);

  const settingsSrc = readFileSync(resolve(ROOT, 'src/components/SettingsModal.tsx'), 'utf8');
  assert.match(settingsSrc, /<FormField[\s\S]*?id="settings-display-name"/);
  assert.match(settingsSrc, /<FormField[\s\S]*?id="settings-current-password"/);
  assert.match(
    settingsSrc,
    /<FormField[\s\S]*?id="settings-new-password"[\s\S]*?hint="At least 8 characters\."/
  );
  assert.match(settingsSrc, /<FormField[\s\S]*?id="settings-confirm-password"/);
  assert.match(settingsSrc, /displayNameInputRef\.current\?\.focus\(\)/);
  assert.match(settingsSrc, /currentPasswordInputRef\.current\?\.focus\(\)/);
  assert.match(settingsSrc, /newPasswordInputRef\.current\?\.focus\(\)/);
  assert.match(settingsSrc, /confirmPasswordInputRef\.current\?\.focus\(\)/);
});
