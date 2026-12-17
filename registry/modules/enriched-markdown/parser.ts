export type InlineNode =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong'; readonly children: readonly InlineNode[] }
  | { readonly kind: 'em'; readonly children: readonly InlineNode[] }
  | { readonly kind: 'strongEm'; readonly children: readonly InlineNode[] }
  | { readonly kind: 'strike'; readonly children: readonly InlineNode[] }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly url: string; readonly children: readonly InlineNode[] };

export interface ListItemNode {
  readonly checked?: boolean;
  readonly depth: number;
  readonly index: number;
  readonly tokens: readonly InlineNode[];
}

export type BlockNode =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly tokens: readonly InlineNode[] }
  | { readonly kind: 'paragraph'; readonly tokens: readonly InlineNode[] }
  | { readonly kind: 'codeBlock'; readonly language: string; readonly code: string }
  | { readonly kind: 'blockquote'; readonly tokens: readonly InlineNode[] }
  | { readonly kind: 'bulletList'; readonly items: readonly ListItemNode[] }
  | { readonly kind: 'orderedList'; readonly items: readonly ListItemNode[] }
  | { readonly kind: 'table'; readonly headers: readonly (readonly InlineNode[])[]; readonly rows: readonly (readonly (readonly InlineNode[])[])[] }
  | { readonly kind: 'thematicBreak' };

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const FENCE_RE = /^```([A-Za-z0-9_+-]*)\s*$/;
const HR_RE = /^(?:---+|\*\*\*+|___+)\s*$/;
const QUOTE_RE = /^>\s?(.*)$/;
const BULLET_RE = /^(\s*)[-*+]\s+(.*)$/;
const TASK_RE = /^\[( |x|X)\]\s+(.*)$/;
const ORDERED_RE = /^(\s*)(\d+)\.\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

export function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    trimmed.startsWith('#')
  );
}

/**
 * Streaming-safe GFM inline tokenizer supporting `code`, `***bold italic***`, `**bold**`,
 * `*italic*`, `~~strike~~`, `[label](url)`, and bare `https://` autolinks without ever
 * throwing on unclosed delimiters mid-stream.
 */
export function parseInline(text: string): InlineNode[] {
  const out: InlineNode[] = [];
  let i = 0;
  let plain = '';

  const flushPlain = () => {
    if (plain.length > 0) {
      out.push({ kind: 'text', text: plain });
      plain = '';
    }
  };

  while (i < text.length) {
    const ch = text[i]!;

    // Inline code: `...`
    if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain();
        out.push({ kind: 'code', text: text.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          if (url.length > 0 && isSafeLinkUrl(url)) {
            flushPlain();
            out.push({ kind: 'link', url, children: parseInline(label) });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bold + italic: ***...***
    if (text.startsWith('***', i)) {
      const close = text.indexOf('***', i + 3);
      if (close > i + 3) {
        flushPlain();
        out.push({ kind: 'strongEm', children: parseInline(text.slice(i + 3, close)) });
        i = close + 3;
        continue;
      }
    }

    // Bold: **...** or __...__
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const delim = text.slice(i, i + 2);
      let close = text.indexOf(delim, i + 2);
      if (close > i + 2) {
        if (delim === '**' && text[close + 2] === '*') {
          let stars = 0;
          for (let k = i + 2; k < close; k++) {
            if (text[k] === '*') stars++;
          }
          if (stars % 2 === 1) close++;
        }
        flushPlain();
        out.push({ kind: 'strong', children: parseInline(text.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (text.startsWith('~~', i)) {
      const close = text.indexOf('~~', i + 2);
      if (close > i + 2) {
        flushPlain();
        out.push({ kind: 'strike', children: parseInline(text.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    // Italic: *...*
    if (ch === '*' && text[i + 1] !== ' ' && text[i + 1] !== '*') {
      const close = text.indexOf('*', i + 1);
      if (close > i + 1 && text[close - 1] !== ' ') {
        flushPlain();
        out.push({ kind: 'em', children: parseInline(text.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
    }

    // Bare autolink: https://... or http://...
    if (text.startsWith('https://', i) || text.startsWith('http://', i)) {
      let end = i;
      while (end < text.length && !/[\s<>)"']/.test(text[end]!)) {
        end++;
      }
      while (end > i && /[.,;:!?]/.test(text[end - 1]!)) {
        end--;
      }
      const url = text.slice(i, end);
      if (url.length > 8) {
        flushPlain();
        out.push({ kind: 'link', url, children: [{ kind: 'text', text: url }] });
        i = end;
        continue;
      }
    }

    plain += ch;
    i++;
  }

  flushPlain();
  return out;
}

/**
 * Parse GFM Markdown into semantic blocks (streaming-safe: unclosed fences render cleanly).
 */
export function parseMarkdown(markdown: string): BlockNode[] {
  const normalized = String(markdown ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return [];
  const lines = normalized.split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (handles unclosed fences during streaming)
    const fence = FENCE_RE.exec(trimmed);
    if (fence) {
      const language = fence[1] ?? '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'codeBlock', language, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push({ kind: 'thematicBreak' });
      i++;
      continue;
    }

    // Heading H1..H6
    const heading = HEADING_RE.exec(trimmed);
    if (heading) {
      const level = Math.min(6, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: 'heading', level, tokens: parseInline(heading[2]!.trim()) });
      i++;
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]!)) {
      const headers = splitTableRow(line).map((c) => parseInline(c));
      const rows: (readonly InlineNode[])[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        rows.push(splitTableRow(lines[i]!).map((c) => parseInline(c)));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = QUOTE_RE.exec(lines[i]!.trim());
        if (!qm) break;
        quoteLines.push(qm[1] ?? '');
        i++;
      }
      blocks.push({ kind: 'blockquote', tokens: parseInline(quoteLines.join('\n')) });
      continue;
    }

    // Unordered / task list
    if (BULLET_RE.test(line)) {
      const items: ListItemNode[] = [];
      let idx = 1;
      while (i < lines.length) {
        const bm = BULLET_RE.exec(lines[i]!);
        if (!bm) break;
        const depth = Math.floor((bm[1]?.length ?? 0) / 2);
        const body = bm[2]!;
        const tm = TASK_RE.exec(body);
        if (tm) {
          items.push({ depth, index: idx++, checked: tm[1]!.toLowerCase() === 'x', tokens: parseInline(tm[2]!) });
        } else {
          items.push({ depth, index: idx++, tokens: parseInline(body) });
        }
        i++;
      }
      blocks.push({ kind: 'bulletList', items });
      continue;
    }

    // Ordered list
    if (ORDERED_RE.test(line)) {
      const items: ListItemNode[] = [];
      while (i < lines.length) {
        const om = ORDERED_RE.exec(lines[i]!);
        if (!om) break;
        const depth = Math.floor((om[1]?.length ?? 0) / 2);
        items.push({ depth, index: Number(om[2]!), tokens: parseInline(om[3]!) });
        i++;
      }
      blocks.push({ kind: 'orderedList', items });
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i]!;
      const nt = next.trim();
      if (
        !nt ||
        FENCE_RE.test(nt) ||
        HR_RE.test(nt) ||
        HEADING_RE.test(nt) ||
        QUOTE_RE.test(nt) ||
        BULLET_RE.test(next) ||
        ORDERED_RE.test(next) ||
        (next.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ kind: 'paragraph', tokens: parseInline(paraLines.join('\n')) });
  }

  return blocks;
}
