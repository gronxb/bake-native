// The React and Octane examples of the public docs, as files of an app. Pure: the pages come in as text.
import { posix } from 'node:path';
import { type Framework, frameworkMarkdown } from '../../docs/src/lib/framework-markdown.ts';

export interface DocExample {
  /** Path under docs/content/docs, and the line of the example's first line of code. */
  page: string;
  line: number;
  /** The first line of code that is not empty: with the page, the name of an example in a list. */
  first: string;
  code: string;
}

interface Block extends DocExample {
  title: string;
  language: string;
}

const FENCE = /^([ \t]*)```(\w+)([^\n]*)\n([\s\S]*?)^[ \t]*```/gm;
const CODE = new Set(['tsx', 'jsx', 'tsrx']);
const EXTENSION = /\.(?:tsx?|tsrx|jsx?)$/;

/** Every fenced block that a reader of one framework sees. */
function blocksOf(page: string, source: string, framework: Framework): Block[] {
  const text = source.replaceAll('\r', '');
  let from = 0;
  return [...frameworkMarkdown(text, framework).matchAll(FENCE)].map(([, indent, language, meta, body]) => {
    // Blocks keep their order, so the search goes on after the last one.
    const at = text.indexOf(body!, from);
    from = at + 1;
    const lines = body!.split('\n').map((line) => (line.startsWith(indent!) ? line.slice(indent!.length) : line));
    return {
      page,
      line: text.slice(0, at).split('\n').length,
      first: lines.find((line) => line.trim())?.trim() ?? '',
      code: lines.join('\n').replace(/[ \t]*\/\/ \[!code[^\]]*\]/g, ''),
      title: /title="([^"]+)"/.exec(meta!)?.[1] ?? '',
      language: language!,
    };
  });
}

/** The examples with markup that a reader of one framework sees on a page. */
export function docExamples(page: string, source: string, framework: Framework): DocExample[] {
  const other = framework === 'react' ? 'octane' : 'react';
  const foreign = new RegExp(String.raw`from ['"](?:@bake-native/)?${other}['"/-]`);
  return (
    blocksOf(page, source, framework)
      .filter((block) => CODE.has(block.language) && !foreign.test(block.code))
      // Octane's compiler reads `.tsrx`, not `.jsx`.
      .filter((block) => (framework === 'octane' ? block.language !== 'jsx' : !block.title.endsWith('.tsrx')))
      .map(({ page, line, first, code }) => ({ page, line, first, code }))
  );
}

/** The component an example defines, or null for a snippet that needs the code around it. */
export function componentOf(code: string): { name: string; how: 'default' | 'named' | 'local' } | null {
  for (const [pattern, how] of [
    [/export default function (\w+)/, 'default'],
    [/export function ([A-Z]\w*)/, 'named'],
    [/export const ([A-Z]\w*)/, 'named'],
    [/export class ([A-Z]\w*)/, 'named'],
    [/^function ([A-Z]\w*)/m, 'local'],
  ] as const) {
    const name = pattern.exec(code)?.[1];
    if (name) return { name, how };
  }
  return null;
}

/** The files of the same folder that an example imports, as the page shows them. */
export function companionFiles(example: DocExample, source: string, framework: Framework): Record<string, string> {
  const files: Record<string, string> = {};
  const shown = blocksOf(example.page, source, framework).filter((block) => block.title);
  const visit = (code: string) => {
    for (const [, path] of code.matchAll(/['"](\.\/[^'"\n]+)['"]/g)) {
      const wanted = posix.basename(path!).replace(EXTENSION, '');
      const block = shown.find(({ title }) => posix.basename(title).replace(EXTENSION, '') === wanted);
      if (!block || wanted === 'App' || files[posix.basename(block.title)] !== undefined) continue;
      files[posix.basename(block.title)] = block.code;
      visit(block.code);
    }
  };
  visit(example.code);
  return files;
}
