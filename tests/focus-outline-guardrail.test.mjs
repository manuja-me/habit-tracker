import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(REPO_ROOT, 'src');

const OUTLINE_SUPPRESSION_CLASS_PATTERN =
  /(?:^|[\s"'`])((?:[a-z0-9_-]+:)*outline-(?:none|0))(?=$|[\s"'`])/g;
const INLINE_OUTLINE_NONE_PATTERN = /\boutline\s*:\s*(?:['"]\s*(?:none|0)\s*['"]|0)\b/i;
const CSS_OUTLINE_NONE_PATTERN = /\boutline\s*:\s*(?:none|0)\b/i;

const FOCUS_VISIBLE_RING_REPLACEMENT =
  /(?:^|[\s"'`])focus-visible:ring-(?:[2-9]|\d{2,}|\[(?:[2-9]|\d{2,})px\])(?=$|[\s"'`])/;
const FOCUS_RING_REPLACEMENT =
  /(?:^|[\s"'`])(?:focus|focus-visible):ring-(?:[2-9]|\d{2,}|\[(?:[2-9]|\d{2,})px\])(?=$|[\s"'`])/;
const FOCUS_VISIBLE_OUTLINE_REPLACEMENT =
  /(?:^|[\s"'`])focus-visible:outline-(?:[2-9]|\d{2,}|\[(?:[2-9]|\d{2,})px\])(?=$|[\s"'`])/;

const NON_INTERACTIVE_TAGS = new Set([
  'div',
  'section',
  'main',
  'aside',
  'article',
  'header',
  'footer',
  'nav',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'span',
  'ul',
  'ol',
  'li',
  'dialog',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'gridcell',
  'link',
  'listbox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
  'treeitem',
]);

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else if (/\.(?:tsx?|css)$/.test(entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

function getLineNumber(sourceFile, pos) {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

function getStaticAttrValue(attr) {
  if (!attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text;
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
    if (ts.isNumericLiteral(expr)) {
      return expr.text;
    }
    if (
      ts.isPrefixUnaryExpression(expr) &&
      expr.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(expr.operand)
    ) {
      return `-${expr.operand.text}`;
    }
  }
  return null;
}

function hasCompliantReplacement(classText, suppressedTokens) {
  const suppressesFocusVisible = suppressedTokens.some((token) =>
    token.startsWith('focus-visible:')
  );

  if (suppressesFocusVisible) {
    return FOCUS_VISIBLE_RING_REPLACEMENT.test(classText);
  }

  return (
    FOCUS_RING_REPLACEMENT.test(classText) || FOCUS_VISIBLE_OUTLINE_REPLACEMENT.test(classText)
  );
}

function extractOutlineSuppressionTokens(text) {
  const tokens = [];
  for (const match of text.matchAll(OUTLINE_SUPPRESSION_CLASS_PATTERN)) {
    tokens.push(match[1]);
  }
  return tokens;
}

function scanTsxOrTs(content, relativePath) {
  const violations = [];
  const scriptKind = relativePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    relativePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKind
  );
  const inspectedNodes = new Set();

  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName.getText(sourceFile);
      let classAttr = null;
      let styleAttr = null;
      let tabIndexValue = null;
      let roleValue = null;

      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
        const name = prop.name.text;
        if (name === 'className') {
          classAttr = prop;
        } else if (name === 'style') {
          styleAttr = prop;
        } else if (name === 'tabIndex') {
          tabIndexValue = getStaticAttrValue(prop);
        } else if (name === 'role') {
          roleValue = getStaticAttrValue(prop);
        }
      }

      const isNonInteractiveTarget =
        NON_INTERACTIVE_TAGS.has(tagName) &&
        (!roleValue || !INTERACTIVE_ROLES.has(roleValue)) &&
        tabIndexValue === '-1';

      if (classAttr?.initializer) {
        inspectedNodes.add(classAttr.initializer);
        const classText = classAttr.initializer.getText(sourceFile);
        const suppressedTokens = extractOutlineSuppressionTokens(classText);

        if (suppressedTokens.length > 0) {
          const suppressesFocusVisible = suppressedTokens.some((token) =>
            token.startsWith('focus-visible:')
          );
          const allowedProgrammaticTarget = isNonInteractiveTarget && !suppressesFocusVisible;

          if (!allowedProgrammaticTarget && !hasCompliantReplacement(classText, suppressedTokens)) {
            violations.push({
              file: relativePath,
              line: getLineNumber(sourceFile, classAttr.getStart(sourceFile)),
              element: `<${tagName}>`,
              token: suppressedTokens.join(', '),
            });
          }
        }
      }

      if (styleAttr?.initializer) {
        const styleText = styleAttr.initializer.getText(sourceFile);
        if (INLINE_OUTLINE_NONE_PATTERN.test(styleText)) {
          const classText = classAttr?.initializer?.getText(sourceFile) ?? '';
          if (!isNonInteractiveTarget && !hasCompliantReplacement(classText, ['outline: none'])) {
            violations.push({
              file: relativePath,
              line: getLineNumber(sourceFile, styleAttr.getStart(sourceFile)),
              element: `<${tagName}>`,
              token: 'style outline: none',
            });
          }
        }
      }
    } else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    ) {
      let ancestor = node;
      let insideInspectedAttr = false;
      while (ancestor) {
        if (inspectedNodes.has(ancestor)) {
          insideInspectedAttr = true;
          break;
        }
        ancestor = ancestor.parent;
      }

      if (!insideInspectedAttr) {
        const text = node.getText(sourceFile);
        const suppressedTokens = extractOutlineSuppressionTokens(text);
        if (suppressedTokens.length > 0 && !hasCompliantReplacement(text, suppressedTokens)) {
          violations.push({
            file: relativePath,
            line: getLineNumber(sourceFile, node.getStart(sourceFile)),
            element: 'string',
            token: suppressedTokens.join(', '),
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

function scanCss(content, relativePath) {
  const violations = [];
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
  const blockPattern = /([^{}]+)\{([^{}]+)\}/g;

  for (const match of stripped.matchAll(blockPattern)) {
    const selectorText = match[1].trim();
    const bodyText = match[2];

    if (!CSS_OUTLINE_NONE_PATTERN.test(bodyText)) continue;

    const selectors = selectorText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const allWebkitTimeSegments =
      selectors.length > 0 &&
      selectors.every((selector) => selector.includes('::-webkit-datetime-edit-'));

    if (!allWebkitTimeSegments) {
      const offset = match.index + match[0].search(CSS_OUTLINE_NONE_PATTERN);
      const line = stripped.slice(0, offset).split('\n').length;
      violations.push({
        file: relativePath,
        line,
        element: selectorText,
        token: 'outline: none',
      });
    }
  }

  return violations;
}

function findFocusOutlineViolations(content, relativePath) {
  if (relativePath.endsWith('.css')) {
    return scanCss(content, relativePath);
  }
  return scanTsxOrTs(content, relativePath);
}

test('findFocusOutlineViolations catches outline suppression on interactive controls without a compliant replacement', () => {
  const badSamples = [
    {
      name: 'ActionMenu menuitem with tabIndex={-1} and focus-visible:outline-none',
      file: 'src/components/ui/ActionMenu.tsx',
      code: `
        export function Menu() {
          return (
            <button type="button" role="menuitem" tabIndex={-1} className="focus-visible:bg-subtle focus-visible:outline-none">
              Edit
            </button>
          );
        }
      `,
    },
    {
      name: 'Search input with focus:border-accent and focus:outline-none',
      file: 'src/components/DailyHabitsList.tsx',
      code: `
        export function Search() {
          return <input type="text" className="border border-main focus:border-accent focus:outline-none" />;
        }
      `,
    },
    {
      name: 'Textarea with focus:border-accent and focus:outline-none',
      file: 'src/components/MinimalHabitItem.tsx',
      code: `
        export function Note() {
          return <textarea className="border border-main focus:border-accent focus:outline-none" />;
        }
      `,
    },
    {
      name: 'Button with outline-0 and no replacement ring',
      file: 'src/components/Example.tsx',
      code: `
        export function Btn() {
          return <button type="button" className="focus-visible:outline-0">Save</button>;
        }
      `,
    },
    {
      name: 'CSS rule suppressing focus outline on interactive control',
      file: 'src/app/globals.css',
      code: `
        .custom-button:focus-visible {
          outline: none;
        }
      `,
    },
  ];

  for (const sample of badSamples) {
    const violations = findFocusOutlineViolations(sample.code, sample.file);
    assert.equal(
      violations.length,
      1,
      `Expected 1 violation for ${sample.name}, got ${JSON.stringify(violations)}`
    );
  }
});

test('findFocusOutlineViolations allows programmatic tabIndex={-1} targets, explicit 2px focus replacements, and webkit time segments', () => {
  const validTsx = `
    export function ValidExamples() {
      return (
        <div>
          <h3 tabIndex={-1} data-modal-focus-target="" className="text-sm font-medium focus:outline-none">
            Modal heading
          </h3>
          <div tabIndex={-1} className="space-y-5 focus:outline-none" />
          <aside
            tabIndex={-1}
            className="focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          />
          <button
            type="button"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent) focus-visible:ring-inset"
          >
            Heatmap cell
          </button>
          <button type="button" role="menuitem" tabIndex={-1} className="focus-visible:bg-subtle focus-visible:-outline-offset-2">
            Menu item
          </button>
        </div>
      );
    }
  `;

  assert.deepEqual(findFocusOutlineViolations(validTsx, 'src/components/Valid.tsx'), []);

  const validCss = `
    input[type='time']::-webkit-datetime-edit-hour-field:focus,
    input[type='time']::-webkit-datetime-edit-minute-field:focus {
      background-color: var(--accent-soft);
      outline: none;
    }
  `;

  assert.deepEqual(findFocusOutlineViolations(validCss, 'src/app/globals.css'), []);
});

test('ActionMenu, DailyHabitsList search input, and MinimalHabitItem note textarea adopt shared focus and input-editorial styles', () => {
  const actionMenuSrc = readFileSync(
    path.join(REPO_ROOT, 'src/components/ui/ActionMenu.tsx'),
    'utf8'
  );
  const dailyListSrc = readFileSync(
    path.join(REPO_ROOT, 'src/components/DailyHabitsList.tsx'),
    'utf8'
  );
  const habitItemSrc = readFileSync(
    path.join(REPO_ROOT, 'src/components/MinimalHabitItem.tsx'),
    'utf8'
  );

  // ActionMenu items inherit global 2px :focus-visible outline with inset offset to avoid overflow-y-auto clipping
  assert.match(actionMenuSrc, /role="menuitem"[\s\S]*?focus-visible:-outline-offset-2/);
  assert.doesNotMatch(actionMenuSrc, /focus-visible:outline-none/);

  // DailyHabitsList search input uses .input-editorial while keeping search icon padding and height overrides
  assert.match(
    dailyListSrc,
    /aria-label="Search habits"\s+className="input-editorial min-h-\[44px\] sm:min-h-\[38px\] pl-8 pr-11 sm:pr-9 text-sm font-sans"/
  );

  // MinimalHabitItem check-in note textarea uses .input-editorial while keeping resize-none, text-sm, leading-relaxed
  assert.match(
    habitItemSrc,
    /id=\{noteTextareaId\}[\s\S]*?className="input-editorial resize-none text-sm leading-relaxed"/
  );
});

test('src/ contains no outline-none, outline-0, or outline: none overrides on interactive controls without a compliant replacement focus ring', () => {
  const files = collectFiles(SRC_DIR);
  const violations = [];

  for (const filePath of files) {
    const relativePath = path.relative(REPO_ROOT, filePath);
    const content = readFileSync(filePath, 'utf8');
    violations.push(...findFocusOutlineViolations(content, relativePath));
  }

  assert.equal(
    violations.length,
    0,
    [
      'Found interactive controls suppressing focus outlines without a compliant >=2px replacement focus ring:',
      ...violations.map((v) => `  ${v.file}:${v.line} (${v.element}): ${v.token}`),
    ].join('\n')
  );
});
