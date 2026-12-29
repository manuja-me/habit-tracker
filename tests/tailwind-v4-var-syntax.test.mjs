import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(REPO_ROOT, 'src');

const LEGACY_VAR_UTILITY_PATTERN =
  /([a-z0-9:/_-]*-\[var\(--[a-z0-9-]+\)\](?:\/[a-z0-9.[\]()_-]+)?)/gi;

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

function findLegacyCssVarClasses(content, relativePath) {
  const violations = [];
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    for (const match of line.matchAll(LEGACY_VAR_UTILITY_PATTERN)) {
      violations.push({
        file: relativePath,
        line: index + 1,
        utility: match[1],
      });
    }
  }

  return violations;
}

test('findLegacyCssVarClasses flags bare [var(--...)] classes and ignores Tailwind v4 and compound arbitrary values', () => {
  const sample = [
    'const validV4 = "bg-(--accent-soft) border-(--positive)/40 hover:border-(--positive)";',
    'const validCompound = "shadow-[inset_3px_0_0_var(--accent)]";',
    'const validCss = "color: var(--text-main);";',
    'const legacySimple = "bg-[var(--accent)]";',
    'const legacyModifiers = "border-[var(--positive)]/40 hover:border-[var(--positive)] focus-visible:outline-[var(--accent)]";',
  ].join('\n');

  const violations = findLegacyCssVarClasses(sample, 'src/components/Example.tsx');

  assert.deepEqual(violations, [
    { file: 'src/components/Example.tsx', line: 4, utility: 'bg-[var(--accent)]' },
    { file: 'src/components/Example.tsx', line: 5, utility: 'border-[var(--positive)]/40' },
    { file: 'src/components/Example.tsx', line: 5, utility: 'hover:border-[var(--positive)]' },
    {
      file: 'src/components/Example.tsx',
      line: 5,
      utility: 'focus-visible:outline-[var(--accent)]',
    },
  ]);
});

test('src/ contains no legacy Tailwind v3 [var(--...)] utility classes', () => {
  const files = collectFiles(SRC_DIR);
  const violations = [];

  for (const filePath of files) {
    const relativePath = path.relative(REPO_ROOT, filePath);
    const content = readFileSync(filePath, 'utf8');
    violations.push(...findLegacyCssVarClasses(content, relativePath));
  }

  assert.equal(
    violations.length,
    0,
    [
      'Found legacy Tailwind v3 [var(--...)] utility classes in src/ (use Tailwind v4 (--...) syntax instead):',
      ...violations.map((v) => `  ${v.file}:${v.line}: ${v.utility}`),
    ].join('\n')
  );
});
