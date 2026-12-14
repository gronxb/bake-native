// Lightweight Shiki-style syntax tokenizer for `bake dev` code frames.
// Produces compact typed token runs (`{ t, v }`) rendered on both Web Shadow DOM
// and native Signal Engine IFC (`<span>` runs) with zero extra runtime dependencies.

export type SyntaxTokenType =
  | 'kw'   // keywords (function, const, return, throw, new, import, @if, ...)
  | 'str'  // strings & template literals
  | 'num'  // numeric literals
  | 'cmt'  // comments
  | 'fn'   // function names & calls
  | 'ty'   // PascalCase types / constructors / components
  | 'tag'  // JSX / HTML tag names
  | 'attr' // JSX attributes / CSS properties / JSON keys
  | 'op'   // operators
  | 'punc' // punctuation & delimiters
  | 'pl';  // plain identifiers & whitespace

export interface SyntaxToken {
  t: SyntaxTokenType;
  v: string;
}

/** StyleSeed warm-dark syntax palette (all colors >= 5:1 contrast on #0d0b0a). */
export const SYNTAX_COLORS: Record<SyntaxTokenType, string> = {
  kw: '#ff8a65',
  str: '#98d89e',
  num: '#f5b971',
  cmt: '#8c807a',
  fn: '#82c6ff',
  ty: '#f2c97d',
  tag: '#ffa288',
  attr: '#d2a8ff',
  op: '#d6c7bf',
  punc: '#9a8d86',
  pl: '#f3ece8',
};

const JS_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'debugger', 'declare', 'default', 'delete', 'do', 'else', 'enum', 'export',
  'extends', 'false', 'finally', 'for', 'from', 'function', 'if', 'implements',
  'import', 'in', 'instanceof', 'interface', 'keyof', 'let', 'new', 'null', 'of',
  'private', 'protected', 'public', 'readonly', 'return', 'static', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var',
  'void', 'while', 'with', 'yield', 'track', 'component',
]);

function pushToken(out: SyntaxToken[], t: SyntaxTokenType, v: string): void {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === t) {
    last.v += v;
  } else {
    out.push({ t, v });
  }
}

function detectLanguage(file: string): 'js' | 'css' | 'json' | 'plain' {
  const lower = file.toLowerCase();
  if (/\.(tsx?|jsx?|mjs|cjs|tsrx)$/.test(lower)) return 'js';
  if (/\.css$/.test(lower)) return 'css';
  if (/\.jsonc?$/.test(lower)) return 'json';
  return 'plain';
}

function tokenizeJsLine(line: string, inBlockComment: boolean): { tokens: SyntaxToken[]; inBlockComment: boolean } {
  const out: SyntaxToken[] = [];
  const n = line.length;
  let i = 0;

  while (i < n) {
    if (inBlockComment) {
      const end = line.indexOf('*/', i);
      if (end < 0) {
        pushToken(out, 'cmt', line.slice(i));
        return { tokens: out, inBlockComment: true };
      }
      pushToken(out, 'cmt', line.slice(i, end + 2));
      i = end + 2;
      inBlockComment = false;
      continue;
    }

    const ch = line[i];

    // Whitespace
    if (ch === ' ' || ch === '\t') {
      let j = i + 1;
      while (j < n && (line[j] === ' ' || line[j] === '\t')) j++;
      pushToken(out, 'pl', line.slice(i, j));
      i = j;
      continue;
    }

    // Line comment
    if (ch === '/' && line[i + 1] === '/') {
      pushToken(out, 'cmt', line.slice(i));
      break;
    }

    // Block comment start
    if (ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end < 0) {
        pushToken(out, 'cmt', line.slice(i));
        return { tokens: out, inBlockComment: true };
      }
      pushToken(out, 'cmt', line.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // String / template literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      pushToken(out, 'str', line.slice(i, j));
      i = j;
      continue;
    }

    // Octane control-flow directive (`@if`, `@for`, `@switch`, `@else`) or decorator
    if (ch === '@' && /[A-Za-z_]/.test(line[i + 1] ?? '')) {
      let j = i + 2;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j++;
      pushToken(out, 'kw', line.slice(i, j));
      i = j;
      continue;
    }

    // JSX tag (`<div`, `</div`, `<App`)
    if (ch === '<' && (line[i + 1] === '/' ? /[A-Za-z]/.test(line[i + 2] ?? '') : /[A-Za-z]/.test(line[i + 1] ?? ''))) {
      const closing = line[i + 1] === '/';
      pushToken(out, 'punc', closing ? '</' : '<');
      i += closing ? 2 : 1;
      let j = i;
      while (j < n && /[A-Za-z0-9_$.-]/.test(line[j])) j++;
      const tagName = line.slice(i, j);
      pushToken(out, /^[A-Z]/.test(tagName) ? 'ty' : 'tag', tagName);
      i = j;
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxXoObB_.eEn]/.test(line[j])) j++;
      pushToken(out, 'num', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifier / keyword / function / type / JSX attribute
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j++;
      const word = line.slice(i, j);
      let nextNonWs = j;
      while (nextNonWs < n && line[nextNonWs] === ' ') nextNonWs++;
      if (JS_KEYWORDS.has(word)) {
        pushToken(out, 'kw', word);
      } else if (line[nextNonWs] === '(') {
        pushToken(out, /^[A-Z]/.test(word) ? 'ty' : 'fn', word);
      } else if (line[j] === '=' && line[j + 1] !== '=' && line[j + 1] !== '>') {
        pushToken(out, 'attr', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        pushToken(out, 'ty', word);
      } else {
        pushToken(out, 'pl', word);
      }
      i = j;
      continue;
    }

    // Multi-char operators
    if (
      (ch === '=' && (line[i + 1] === '>' || line[i + 1] === '=')) ||
      (ch === '!' && line[i + 1] === '=') ||
      (ch === '&' && line[i + 1] === '&') ||
      (ch === '|' && line[i + 1] === '|') ||
      (ch === '?' && (line[i + 1] === '?' || line[i + 1] === '.'))
    ) {
      const len = (line[i + 2] === '=' && (ch === '=' || ch === '!')) ? 3 : 2;
      pushToken(out, 'op', line.slice(i, i + len));
      i += len;
      continue;
    }

    // Single-char operators vs punctuation
    if ('=+-*/%<>!&|?:~^'.includes(ch)) {
      pushToken(out, 'op', ch);
      i++;
      continue;
    }
    if ('()[]{};,.'.includes(ch)) {
      pushToken(out, 'punc', ch);
      i++;
      continue;
    }

    pushToken(out, 'pl', ch);
    i++;
  }

  return { tokens: out, inBlockComment };
}

function tokenizeCssLine(line: string, inBlockComment: boolean): { tokens: SyntaxToken[]; inBlockComment: boolean } {
  const out: SyntaxToken[] = [];
  const n = line.length;
  let i = 0;

  while (i < n) {
    if (inBlockComment) {
      const end = line.indexOf('*/', i);
      if (end < 0) {
        pushToken(out, 'cmt', line.slice(i));
        return { tokens: out, inBlockComment: true };
      }
      pushToken(out, 'cmt', line.slice(i, end + 2));
      i = end + 2;
      inBlockComment = false;
      continue;
    }
    const ch = line[i];
    if (ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end < 0) {
        pushToken(out, 'cmt', line.slice(i));
        return { tokens: out, inBlockComment: true };
      }
      pushToken(out, 'cmt', line.slice(i, end + 2));
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n && line[j] !== ch) j += line[j] === '\\' ? 2 : 1;
      if (j < n) j++;
      pushToken(out, 'str', line.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '@' && /[a-zA-Z-]/.test(line[i + 1] ?? '')) {
      let j = i + 2;
      while (j < n && /[a-zA-Z0-9-]/.test(line[j])) j++;
      pushToken(out, 'kw', line.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '#' && /[0-9a-fA-F]{3,8}/.test(line.slice(i + 1))) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-F]/.test(line[j])) j++;
      pushToken(out, 'num', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9.a-zA-Z%]/.test(line[j])) j++;
      pushToken(out, 'num', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[a-zA-Z_-]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_-]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (line[j] === ':') pushToken(out, 'attr', word);
      else if (line[j] === '(') pushToken(out, 'fn', word);
      else pushToken(out, 'pl', word);
      i = j;
      continue;
    }
    if ('{}();:,.'.includes(ch)) {
      pushToken(out, 'punc', ch);
      i++;
      continue;
    }
    pushToken(out, 'pl', ch);
    i++;
  }
  return { tokens: out, inBlockComment };
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const out: SyntaxToken[] = [];
  const n = line.length;
  let i = 0;
  while (i < n) {
    const ch = line[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < n && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
      if (j < n) j++;
      let k = j;
      while (k < n && line[k] === ' ') k++;
      pushToken(out, line[k] === ':' ? 'attr' : 'str', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[0-9-]/.test(ch) && /[0-9]/.test(ch === '-' ? (line[i + 1] ?? '') : ch)) {
      let j = i + 1;
      while (j < n && /[0-9.eE+-]/.test(line[j])) j++;
      pushToken(out, 'num', line.slice(i, j));
      i = j;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-z]/.test(line[j])) j++;
      const word = line.slice(i, j);
      pushToken(out, word === 'true' || word === 'false' || word === 'null' ? 'kw' : 'pl', word);
      i = j;
      continue;
    }
    if ('{}[],:'.includes(ch)) {
      pushToken(out, 'punc', ch);
      i++;
      continue;
    }
    pushToken(out, 'pl', ch);
    i++;
  }
  return out;
}

/** Highlight a list of code-frame source lines for a given file extension. */
export function highlightCodeLines(file: string, lines: readonly string[]): SyntaxToken[][] {
  const lang = detectLanguage(file);
  if (lang === 'plain') {
    return lines.map((v) => (v ? [{ t: 'pl', v }] : []));
  }
  if (lang === 'json') {
    return lines.map(tokenizeJsonLine);
  }
  let inBlockComment = false;
  return lines.map((line) => {
    const res = lang === 'css' ? tokenizeCssLine(line, inBlockComment) : tokenizeJsLine(line, inBlockComment);
    inBlockComment = res.inBlockComment;
    return res.tokens;
  });
}
