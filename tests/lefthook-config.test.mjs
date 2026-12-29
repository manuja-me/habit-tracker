import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const lefthookConfig = readFileSync(new URL('../lefthook.yml', import.meta.url), 'utf8');

test('lefthook.yml excludes scripts/** with glob syntax (not regex) for the eslint hook', () => {
  const excludeMatch = lefthookConfig.match(/^\s*exclude:\s*(.+)$/m);
  assert.ok(excludeMatch, 'lefthook.yml must define an exclude rule for the eslint hook');

  const excludeValue = excludeMatch[1].trim();
  assert.equal(
    excludeValue,
    "'scripts/**'",
    "lefthook.yml exclude must use glob syntax 'scripts/**'"
  );
  assert.equal(
    /[\^$|()]/.test(excludeValue),
    false,
    'lefthook.yml exclude must not contain regular-expression tokens'
  );
});

test('lefthook.yml runs eslint with --max-warnings=0 and --no-warn-ignored', () => {
  const runMatch = lefthookConfig.match(/^\s*run:\s*(npx eslint .+)$/m);
  assert.ok(runMatch, 'lefthook.yml must define an eslint run command');

  const runCommand = runMatch[1];
  assert.ok(
    runCommand.includes('--max-warnings=0'),
    'lefthook.yml eslint hook must keep --max-warnings=0'
  );
  assert.ok(
    runCommand.includes('--no-warn-ignored'),
    'lefthook.yml eslint hook must include --no-warn-ignored'
  );
});

test('npx lefthook validate succeeds for lefthook.yml', () => {
  const result = spawnSync('npx', ['lefthook', 'validate'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });

  assert.equal(
    result.status,
    0,
    `npx lefthook validate failed with status ${result.status}: ${result.stdout}${result.stderr}`
  );
});
