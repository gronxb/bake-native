import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, test } from 'vitest';
import { readViewSpec } from '../../../packages/codegen/src/index.ts';
import { MarkdownBlocks } from '../../../registry/modules/enriched-markdown/markdown.web.tsx';
import { MarkdownBlocks as PortableMarkdownBlocks } from '../../../registry/modules/enriched-markdown/markdown.portable.tsx';
import {
  isSafeLinkUrl,
  parseInline,
  parseMarkdown,
  type BlockNode,
} from '../../../registry/modules/enriched-markdown/parser.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const specPath = join(repo, 'registry/modules/enriched-markdown/EnrichedMarkdown.native.ts');

describe('enriched-markdown registry view: spec, GFM parser, URL sanitization, and rendering', () => {
  test('EnrichedMarkdown.native.ts parses cleanly with readViewSpec', () => {
    const spec = readViewSpec(readFileSync(specPath, 'utf8'), 'EnrichedMarkdown.native.ts');
    assert.equal(spec.name, 'EnrichedMarkdown');
    assert.equal(spec.role, 'document');
    assert.equal(spec.interactive, true);
    assert.deepEqual(
      spec.props.map((p) => p.name).sort(),
      ['allowFontScaling', 'markdown', 'markdownStyleJson', 'selectable', 'streaming'],
    );
    assert.equal(spec.props.find((p) => p.name === 'selectable')?.default, true);
    assert.equal(spec.props.find((p) => p.name === 'allowFontScaling')?.default, true);
    assert.equal(spec.props.find((p) => p.name === 'streaming')?.default, false);
    assert.deepEqual(spec.events.map((e) => e.name).sort(), ['onContentSizeChange', 'onLinkLongPress', 'onLinkPress']);
  });

  test('parseMarkdown handles headings H1-H6, paragraphs, CRLF, and horizontal rules', () => {
    const md = [
      '# H1',
      '## H2',
      '### H3',
      '#### H4',
      '##### H5',
      '###### H6',
      '####### Not a heading',
      '',
      'Line one\r\nLine two',
      '',
      '---',
      '*****',
      '____',
    ].join('\r\n');

    const blocks = parseMarkdown(md);
    const headings = blocks.filter((b) => b.kind === 'heading');
    assert.equal(headings.length, 6);
    assert.deepEqual(
      headings.map((h) => h.level),
      [1, 2, 3, 4, 5, 6],
    );

    const paragraphs = blocks.filter((b) => b.kind === 'paragraph');
    assert.equal(paragraphs.length, 2);
    assert.deepEqual(paragraphs[0]!.tokens, [{ kind: 'text', text: '####### Not a heading' }]);
    assert.deepEqual(paragraphs[1]!.tokens, [{ kind: 'text', text: 'Line one\nLine two' }]);

    assert.equal(blocks.filter((b) => b.kind === 'thematicBreak').length, 3);
  });

  test('parseInline handles bold, italic, bold+italic, strikethrough, inline code, and nested formatting', () => {
    const nodes = parseInline('**bold** __alt__ *em* ***both*** ~~del~~ `code` **outer *inner***');
    assert.deepEqual(
      nodes.filter((n) => n.kind !== 'text').map((n) => n.kind),
      ['strong', 'strong', 'em', 'strongEm', 'strike', 'code', 'strong'],
    );
    const nested = nodes[nodes.length - 1]!;
    assert.equal(nested.kind, 'strong');
    if (nested.kind === 'strong') {
      assert.deepEqual(nested.children, [
        { kind: 'text', text: 'outer ' },
        { kind: 'em', children: [{ kind: 'text', text: 'inner' }] },
      ]);
    }

    // Delimiters with spaces around single * are not treated as italic (e.g. math: 2 * 3 * 4)
    assert.deepEqual(parseInline('2 * 3 * 4'), [{ kind: 'text', text: '2 * 3 * 4' }]);
    // Empty bold **** does not loop or emit empty strong node
    assert.deepEqual(parseInline('****'), [{ kind: 'text', text: '****' }]);
  });

  test('parseMarkdown parses fenced code blocks, lists, blockquotes, and GFM tables', () => {
    const md = [
      '```ts',
      'const a = 1;',
      'const b = 2;',
      '```',
      '',
      '> First quote',
      '> Second **bold**',
      '',
      '- [x] Done',
      '- [ ] Pending',
      '  * Child item',
      '',
      '3. Third',
      '4. Fourth',
      '',
      '| Name | Value |',
      '| :--- | ---: |',
      '| `k` | **v** |',
    ].join('\n');

    const blocks = parseMarkdown(md);
    assert.deepEqual(
      blocks.map((b) => b.kind),
      ['codeBlock', 'blockquote', 'bulletList', 'orderedList', 'table'],
    );

    const code = blocks[0]!;
    assert.equal(code.kind, 'codeBlock');
    if (code.kind === 'codeBlock') {
      assert.equal(code.language, 'ts');
      assert.equal(code.code, 'const a = 1;\nconst b = 2;');
    }

    const bullets = blocks[2]!;
    assert.equal(bullets.kind, 'bulletList');
    if (bullets.kind === 'bulletList') {
      assert.equal(bullets.items.length, 3);
      assert.equal(bullets.items[0]!.checked, true);
      assert.equal(bullets.items[1]!.checked, false);
      assert.equal(bullets.items[2]!.depth, 1);
      assert.equal(bullets.items[2]!.checked, undefined);
    }

    const ordered = blocks[3]!;
    assert.equal(ordered.kind, 'orderedList');
    if (ordered.kind === 'orderedList') {
      assert.deepEqual(
        ordered.items.map((i) => i.index),
        [3, 4],
      );
    }

    const table = blocks[4]!;
    assert.equal(table.kind, 'table');
    if (table.kind === 'table') {
      assert.equal(table.headers.length, 2);
      assert.equal(table.rows.length, 1);
      assert.deepEqual(table.rows[0]![0], [{ kind: 'code', text: 'k' }]);
      assert.deepEqual(table.rows[0]![1], [{ kind: 'strong', children: [{ kind: 'text', text: 'v' }] }]);
    }
  });

  test('URL sanitization blocks XSS/disallowed schemes in isSafeLinkUrl, parseInline, and MarkdownBlocks', () => {
    for (const safe of [
      'https://bake-native.com/docs',
      'http://localhost:8080',
      'HTTPS://EXAMPLE.COM',
      'mailto:team@bake-native.com',
      'tel:+15550100',
      '/docs/getting-started',
      '#section-1',
    ]) {
      assert.equal(isSafeLinkUrl(safe), true, `expected safe: ${safe}`);
    }

    for (const unsafe of [
      '',
      '   ',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '  javascript:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'blob:https://example.com/uuid',
      '//evil.example/phish',
      'https://example.com/\u0000evil',
    ]) {
      assert.equal(isSafeLinkUrl(unsafe), false, `expected unsafe: ${unsafe}`);
    }

    // parseInline must never emit link nodes for unsafe schemes
    const xssNodes = parseInline('[Click](javascript:alert(1)) and [Phish](//evil.com)');
    assert.equal(
      xssNodes.some((n) => n.kind === 'link'),
      false,
      'unsafe schemes must not produce link AST nodes',
    );

    // Safe links and bare autolinks work and strip trailing punctuation
    const safeNodes = parseInline('[**Docs**](https://bake-native.com) and https://example.com/a.');
    const links = safeNodes.filter((n) => n.kind === 'link');
    assert.equal(links.length, 2);
    assert.equal(links[0]!.url, 'https://bake-native.com');
    assert.equal(links[1]!.url, 'https://example.com/a');

    // Defense-in-depth: MarkdownBlocks must not emit <a> for manually constructed unsafe link nodes
    const craftedBlocks: BlockNode[] = [
      {
        kind: 'paragraph',
        tokens: [
          { kind: 'link', url: 'javascript:alert(1)', children: [{ kind: 'text', text: 'bad' }] },
          { kind: 'text', text: ' ' },
          { kind: 'link', url: 'https://bake-native.com', children: [{ kind: 'text', text: 'good' }] },
        ],
      },
    ];
    const html = renderToStaticMarkup(React.createElement(MarkdownBlocks, { blocks: craftedBlocks }));
    assert.ok(!html.includes('javascript:'), 'rendered HTML must never contain javascript: URI');
    assert.equal((html.match(/<a\b/g) ?? []).length, 1, 'only the safe link should render an <a> tag');
    assert.ok(html.includes('bad') && html.includes('good'));
    assert.match(html, /<a\b[^>]*href="https:\/\/bake-native\.com"[^>]*>good<\/a>/);

    // Desktop exposes interactive text runs instead of HTML anchors.
    const desktop = renderToStaticMarkup(React.createElement(PortableMarkdownBlocks, { blocks: craftedBlocks }));
    assert.ok(!desktop.includes('javascript:'));
    assert.ok(desktop.includes('bad'));
    assert.equal((desktop.match(/role="link"/g) ?? []).length, 1);
    assert.match(desktop, /<bake-text\b[^>]*role="link"[^>]*>good<\/bake-text>/);
  });

  test('empty, nullish, and malformed streaming inputs never throw', () => {
    assert.deepEqual(parseMarkdown(''), []);
    assert.deepEqual(parseMarkdown('   \n\t  '), []);
    assert.deepEqual(parseMarkdown(null as unknown as string), []);

    const streaming = parseMarkdown('Partial **bold and [link](https://ex\n\n```js\nlet x =');
    assert.equal(streaming.length, 2);
    assert.equal(streaming[0]!.kind, 'paragraph');
    assert.equal(streaming[1]!.kind, 'codeBlock');
  });
});
