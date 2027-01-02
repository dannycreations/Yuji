import { describe, expect, test } from 'bun:test';

import { splitMarkdownBlocks } from '@yuji/client/helpers/MarkdownHelper';

describe('splitMarkdownBlocks', () => {
  test('returns empty array for empty content', () => {
    expect(splitMarkdownBlocks('')).toEqual([]);
  });

  test('splits top-level paragraphs and handles trailing blank lines', () => {
    expect(splitMarkdownBlocks('First\n\nSecond\n\n')).toEqual(['First\n', 'Second\n\n']);
    expect(splitMarkdownBlocks('First\r\n\r\nSecond')).toEqual(['First\r\n', 'Second']);
  });

  test('keeps fenced code blocks with blank lines and nested fences intact', () => {
    const md = 'Intro\n\n````md\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n````\n\nOutro';
    expect(splitMarkdownBlocks(md)).toEqual(['Intro\n', '````md\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n````\n', 'Outro']);
  });

  test('does not open a fence for single-line inline backticks', () => {
    expect(splitMarkdownBlocks('```inline```\n\nNext')).toEqual(['```inline```\n', 'Next']);
  });

  test('keeps multiline math blocks intact while allowing single-line math to split', () => {
    expect(splitMarkdownBlocks('$$\na = 1\n\nb = 2\n$$\n\nAfter')).toEqual(['$$\na = 1\n\nb = 2\n$$\n', 'After']);
    expect(splitMarkdownBlocks('$$a = 1$$\n\nAfter')).toEqual(['$$a = 1$$\n', 'After']);
  });

  test('keeps loose lists and blockquotes together', () => {
    expect(splitMarkdownBlocks('- a\n\n- b\n\nPara 1\n\nPara 2')).toEqual(['- a\n\n- b\n\nPara 1\n', 'Para 2']);
    expect(splitMarkdownBlocks('- a\n\n  sub\n\n- b')).toEqual(['- a\n\n  sub\n\n- b']);
    expect(splitMarkdownBlocks('> one\n\n> two')).toEqual(['> one\n\n> two']);
  });

  test('falls back to a single block for reference or footnote definitions outside fences', () => {
    const withRef = 'See [doc][1]\n\nMiddle\n\n[1]: https://example.com';
    expect(splitMarkdownBlocks(withRef)).toEqual([withRef]);

    const withFootnote = 'Text[^1]\n\nMore\n\n[^1]: Note';
    expect(splitMarkdownBlocks(withFootnote)).toEqual([withFootnote]);

    const insideFence = '```md\n[1]: https://example.com\n```\n\nNext';
    expect(splitMarkdownBlocks(insideFence)).toEqual(['```md\n[1]: https://example.com\n```\n', 'Next']);
  });
});
