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

test('desktop forwards both link gestures and web keeps semantic links and list numbering', () => {
  const url = 'https://example.org/docs';
  const blocks = parseMarkdown(`[Docs](${url})\n\n3. Next step`);
  const onLinkPress = vi.fn();
  const onLinkLongPress = vi.fn();
  const [paragraph] = childrenOf(MarkdownBlocks({ blocks, onLinkPress, onLinkLongPress }));
  const [link] = childrenOf(paragraph);
  if (!isValidElement<{ onClick(): void; onPointerDown(event: { button: number }): void }>(link)) {
    throw new Error('Expected a link');
  }
  expect(link.props).toMatchObject({ role: 'link' });
  // What the desktop hosts send: pointerdown for each button, and a click for the primary one.
  link.props.onPointerDown({ button: 0 });
  link.props.onClick();
  expect(onLinkPress).toHaveBeenCalledExactlyOnceWith({ url });
  expect(onLinkLongPress).not.toHaveBeenCalled();
  link.props.onPointerDown({ button: 2 });
  expect(onLinkLongPress).toHaveBeenCalledExactlyOnceWith({ url });
  expect(onLinkPress).toHaveBeenCalledOnce();
  const html = renderToStaticMarkup(<WebBlocks blocks={blocks} />);
  expect(html).toContain(`href="${url}"`);
  expect(html).toContain('<ol start="3"');
  expect(html).toContain('>Next step</li>');
});
