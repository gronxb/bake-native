// Escape hatch comments (`bake-allow <id>`) and markup source-line refinement.

// True when a `bake-allow <id>` comment (`//` in JS, block comment in CSS) names `id` on `line`,
// or alone on the line above.
export function allowed(text: string, line: number, id: string): boolean {
  const lines = text.split(/\r?\n/);
  const names = (s: string | undefined): string[] =>
    [...(s ?? '').matchAll(/bake-allow\s+([\w-]+(?:[\s,]+[\w-]+)*)/g)].flatMap((m) => m[1].split(/[\s,]+/));
  if (names(lines[line - 1]).includes(id)) return true;
  const above = lines[line - 2];
  return /^\s*(\/\/|\/\*|\{\/\*)\s*bake-allow\b/.test(above ?? '') && names(above).includes(id);
}

/**
 * The source line of a markup finding. A plan maps to the line of its outermost element, so
 * this finds the nth `<tag` from there and, for an attribute or a handler, the line of that
 * name inside the element's opening tag.
 */
export function refineLine(text: string | null | undefined, line: number, issue: any): number {
  if (!text || issue.tag === undefined) return line;
  const lines = text.split('\n');
  let from = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) from += lines[i].length + 1;
  const open = new RegExp(`<${issue.tag.replace(/[^\w-]/g, '')}(?=[\\s/>])`, 'g');
  open.lastIndex = from;
  let m = open.exec(text);
  for (let k = 0; m && k < issue.nth; k++) m = open.exec(text);
  if (!m) return line;
  let at = m.index;
  if (!issue.id.startsWith('element-')) {
    // The opening tag ends at the first `>` outside {expressions} (handlers contain `=>`).
    let end = at,
      depth = 0;
    for (; end < text.length; end++) {
      const c = text[end];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const opening = text.slice(at, end);
    const name = issue.subject.replace(/[^\w-]/g, '');
    const a = new RegExp(`(^|[\\s{])${name}(?=[\\s=/>}]|$)`).exec(opening);
    if (a) at += a.index + a[1].length;
  }
  return text.slice(0, at).split('\n').length;
}
