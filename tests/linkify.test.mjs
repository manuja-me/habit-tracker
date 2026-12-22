import assert from 'node:assert/strict';
import test from 'node:test';
import { hasLinks, parseTextWithLinks } from '../src/lib/utils/linkify.ts';

test('standalone https URL becomes clickable link', () => {
  assert.equal(hasLinks('https://gpui.rs/docs/'), true);
  assert.deepEqual(parseTextWithLinks('https://gpui.rs/docs/'), [
    { type: 'link', value: 'https://gpui.rs/docs/', href: 'https://gpui.rs/docs/' },
  ]);
});

test('inline text with URL preserves surrounding copy', () => {
  assert.deepEqual(parseTextWithLinks('Read https://example.com/guide tomorrow'), [
    { type: 'text', value: 'Read ' },
    { type: 'link', value: 'https://example.com/guide', href: 'https://example.com/guide' },
    { type: 'text', value: ' tomorrow' },
  ]);
});

test('www. URLs get https:// prefix without catching email or path substrings', () => {
  assert.deepEqual(parseTextWithLinks('Visit www.example.com for details'), [
    { type: 'text', value: 'Visit ' },
    { type: 'link', value: 'www.example.com', href: 'https://www.example.com/' },
    { type: 'text', value: ' for details' },
  ]);
  assert.equal(hasLinks('hello@www.example.com'), false);
  assert.equal(hasLinks('foo/www.example.com'), false);
});

test('query params and hash fragments stay inside href', () => {
  const input = 'https://example.com/search?q=habit&page=2#top';
  assert.deepEqual(parseTextWithLinks(input), [
    { type: 'link', value: input, href: input },
  ]);
});

test('trailing sentence punctuation and unbalanced closing parens are excluded', () => {
  assert.deepEqual(parseTextWithLinks('Check https://example.com/a, https://example.com/b.'), [
    { type: 'text', value: 'Check ' },
    { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
    { type: 'text', value: ', ' },
    { type: 'link', value: 'https://example.com/b', href: 'https://example.com/b' },
    { type: 'text', value: '.' },
  ]);

  assert.deepEqual(parseTextWithLinks('(see https://example.com/docs).'), [
    { type: 'text', value: '(see ' },
    { type: 'link', value: 'https://example.com/docs', href: 'https://example.com/docs' },
    { type: 'text', value: ').' },
  ]);
});

test('balanced parentheses in URLs are preserved', () => {
  const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)';
  assert.deepEqual(parseTextWithLinks(`Docs: ${wiki}`), [
    { type: 'text', value: 'Docs: ' },
    { type: 'link', value: wiki, href: wiki },
  ]);
});

test('multi-line notes parse multiple links cleanly', () => {
  const input = 'First: https://one.example\nSecond: http://two.example/path';
  assert.deepEqual(parseTextWithLinks(input), [
    { type: 'text', value: 'First: ' },
    { type: 'link', value: 'https://one.example', href: 'https://one.example/' },
    { type: 'text', value: '\nSecond: ' },
    { type: 'link', value: 'http://two.example/path', href: 'http://two.example/path' },
  ]);
});

test('unsafe schemes and plain text stay plain text', () => {
  for (const sample of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'Just a normal daily note with no links.',
  ]) {
    assert.equal(hasLinks(sample), false, `should not linkify: ${sample}`);
  }
});
