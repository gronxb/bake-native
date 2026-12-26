// Markdown to a plain tree for the screens. While an answer streams only its last block is read
// again: finished blocks keep their identity, so their rows are not drawn again.
import { splitMarkdownBlocks } from '@t3tools/shared/markdownStreamBlocks';
import type { Root, RootContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

export type MarkdownNode = RootContent;
export type MarkdownBlock = readonly MarkdownNode[];

const KEPT_BLOCKS = 600;
const parser = unified().use(remarkParse).use(remarkGfm).freeze();
const kept = new Map<string, MarkdownBlock>();

function block(text: string): MarkdownBlock {
  const known = kept.get(text);
  if (known) return known;
  const made = (parser.parse(text) as Root).children;
  kept.set(text, made);
  if (kept.size > KEPT_BLOCKS) kept.delete(kept.keys().next().value!);
  return made;
}

/** The blocks of a text; a text whose parts depend on each other is one block. */
export const markdownBlocks = (text: string): readonly MarkdownBlock[] =>
  (splitMarkdownBlocks(text) ?? [text]).map(block);
