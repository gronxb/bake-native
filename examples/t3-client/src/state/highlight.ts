// Colours for code. One small scanner for the languages an agent writes most: it finds comments,
// strings, numbers and keywords, and leaves the rest plain. It is no parser and never fails.
export type TokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'call' | 'added' | 'removed' | 'mark';
export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const words = (list: string) => new Set(list.split(' '));
const SCRIPT = words(
  'as async await break case catch class const continue default delete do else enum export extends false finally for from function get if implements import in instanceof interface let new null of private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while yield',
);
const PYTHON = words(
  'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
);
const SHELL = words(
  'if then else elif fi for in do done while case esac function return export local cd echo exit set',
);
const SQL = words(
  'select from where and or not null is in as on join left right inner outer full group by order having limit offset insert into values update set delete create table index view drop alter add primary key references default unique distinct union all case when then else end asc desc with returning exists between like',
);
const SYSTEM = words(
  'as async await break case class const continue crate default defer do else enum extends extern false final fn for func fun go guard if impl import in init interface internal let loop match mod module move mut new nil null object open override package private protocol pub public range ref return self Self sealed static struct super switch throw throws trait true try type typealias unsafe use val var virtual void when where while',
);

interface Language {
  readonly keywords: ReadonlySet<string>;
  readonly comment: string;
  readonly ignoreCase?: boolean;
}
const C_LIKE = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const HASH = String.raw`#[^\n]*`;
const script: Language = { keywords: SCRIPT, comment: C_LIKE };
const system: Language = { keywords: SYSTEM, comment: C_LIKE };
const python: Language = { keywords: PYTHON, comment: HASH };
const shell: Language = { keywords: SHELL, comment: String.raw`(?<![^\s])#[^\n]*` };
const LANGUAGES: Readonly<Record<string, Language>> = {
  ...Object.fromEntries(
    ['ts', 'tsx', 'js', 'jsx', 'mjs', 'typescript', 'javascript', 'json', 'jsonc'].map((id) => [id, script]),
  ),
  ...Object.fromEntries(
    ['rs', 'rust', 'go', 'swift', 'kt', 'kotlin', 'java', 'c', 'cpp', 'cs', 'dart', 'css', 'scss', 'php'].map((id) => [
      id,
      system,
    ]),
  ),
  ...Object.fromEntries(['py', 'python', 'rb', 'ruby', 'yaml', 'yml', 'toml'].map((id) => [id, python])),
  ...Object.fromEntries(['sh', 'bash', 'zsh', 'shell', 'console', 'dockerfile'].map((id) => [id, shell])),
  sql: { keywords: SQL, comment: String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, ignoreCase: true },
};
const STRING = String.raw`"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\`(?:\\.|[^\`\\])*\`?`;
const patterns = new Map<Language, RegExp>();

function push(tokens: Token[], kind: TokenKind, text: string) {
  const last = tokens.at(-1);
  if (last?.kind === kind) tokens[tokens.length - 1] = { kind, text: last.text + text };
  else if (text) tokens.push({ kind, text });
}

/** A patch: the first character of a line decides its colour. */
function diff(code: string): readonly Token[] {
  const tokens: Token[] = [];
  const lines = code.split('\n');
  for (const [index, line] of lines.entries()) {
    const kind = line.startsWith('@@') ? 'mark' : line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : 'plain';
    push(tokens, kind, index < lines.length - 1 ? `${line}\n` : line);
  }
  return tokens;
}

export function highlight(code: string, name: string): readonly Token[] {
  const id = name.toLowerCase();
  if (id === 'diff' || id === 'patch') return diff(code);
  const language = LANGUAGES[id];
  if (!language) return code ? [{ kind: 'plain', text: code }] : [];
  let pattern = patterns.get(language);
  if (!pattern) {
    pattern = new RegExp(`(${language.comment})|(${STRING})|\\b(\\d[\\w.]*)|([A-Za-z_$][\\w$]*)`, 'g');
    patterns.set(language, pattern);
  }
  const tokens: Token[] = [];
  let end = 0;
  for (const match of code.matchAll(pattern)) {
    const [text, comment, string, number, word] = match;
    push(tokens, 'plain', code.slice(end, match.index));
    end = match.index + text.length;
    if (comment !== undefined) push(tokens, 'comment', text);
    else if (string !== undefined) push(tokens, 'string', text);
    else if (number !== undefined) push(tokens, 'number', text);
    else if (language.keywords.has(language.ignoreCase ? word!.toLowerCase() : word!)) push(tokens, 'keyword', text);
    else push(tokens, code[end] === '(' ? 'call' : 'plain', text);
  }
  push(tokens, 'plain', code.slice(end));
  return tokens;
}
