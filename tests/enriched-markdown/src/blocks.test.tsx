import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { Text, View } from '@bake-native/react';
import { MarkdownBlocks } from '../native/enriched-markdown/markdown.portable';
import { MarkdownBlocks as WebBlocks } from '../native/enriched-markdown/markdown.web';
import { parseMarkdown } from '../native/enriched-markdown/parser';

function childrenOf(node: ReactNode) {
  if (!isValidElement<{ children?: ReactNode }>(node)) throw new Error('Expected a renderer element');
  return Children.toArray(node.props.children);
}

test('desktop exposes plain replies as the paragraph text and preserves heading and list roles', () => {
  const reply = 'End-to-end encrypted relay session active across all screens.';
  const blocks = parseMarkdown(`# Status\n\n${reply}\n\n3. Next step`);
  const [heading, paragraph, list] = childrenOf(MarkdownBlocks({ blocks }));
  expect(heading).toMatchObject({ type: Text, props: { role: 'heading', 'aria-level': 1 } });
  expect(paragraph).toMatchObject({ type: Text, props: { role: 'paragraph' } });
  expect(childrenOf(paragraph)).toEqual([reply]);
  expect(list).toMatchObject({ type: View, props: { role: 'list' } });
  const [item] = childrenOf(list);
  expect(item).toMatchObject({ type: Text, props: { role: 'listitem' } });
  expect(childrenOf(item).join('')).toBe('3. Next step');
});

test('desktop keeps the line breaks of a paragraph, a quote and a code block', () => {
  const lines = { paragraph: 'one\ntwo', quote: 'three\nfour', code: 'if (a) {\n  b();\n}' };
  const markdown = `${lines.paragraph}\n\n> three\n> four\n\n\`\`\`js\n${lines.code}\n\`\`\``;
  const [paragraph, quote, codeBlock] = childrenOf(MarkdownBlocks({ blocks: parseMarkdown(markdown) }));
  const [code] = childrenOf(codeBlock);
  for (const [text, content] of [
    [paragraph, lines.paragraph],
    [quote, lines.quote],
    [code, lines.code],
  ] as const) {
    expect(childrenOf(text).join('')).toBe(content);
    expect(text).toMatchObject({ type: Text, props: { style: { whiteSpace: 'pre-wrap' } } });
  }
});

test('desktop forwards both link gestures and web keeps semantic links and list numbering', () => {
  const url = 'https://example.org/docs';
  const blocks = parseMarkdown(`[Docs](${url})\n\n3. Next step`);
  const onLinkPress = vi.fn();
  const onLinkLongPress = vi.fn();
  const [paragraph] = childrenOf(MarkdownBlocks({ blocks, onLinkPress, onLinkLongPress }));
  const [link] = childrenOf(paragraph);
  if (!isValidElement<{ onClick(): void; onContextMenu(event: { preventDefault(): void }): void }>(link)) {
    throw new Error('Expected a link');
  }
  expect(link.props).toMatchObject({ role: 'link' });
  link.props.onClick();
  link.props.onContextMenu({ preventDefault: vi.fn() });
  expect(onLinkPress).toHaveBeenCalledWith({ url });
  expect(onLinkLongPress).toHaveBeenCalledWith({ url });
  const html = renderToStaticMarkup(<WebBlocks blocks={blocks} />);
  expect(html).toContain(`href="${url}"`);
  expect(html).toContain('<ol start="3"');
  expect(html).toContain('>Next step</li>');
});
