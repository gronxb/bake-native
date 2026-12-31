// Which Swift module classes a package can create and register by itself. It reads the source, so it follows a
// narrow rule and says "unclear" for everything outside of it. It never guesses.

/** A module class that `<Name>()` creates, so the generated entry point can register it. */
export interface RegisteredModule {
  module: string;
  className: string;
}

/** A module whose class the generated entry point cannot create, and why not. */
export interface UnclearModule {
  /** The JS name; null when the source does not show it. */
  module: string | null;
  className: string | null;
  file: string;
  reason: string;
}

export interface SwiftModules {
  registered: RegisteredModule[];
  unclear: UnclearModule[];
}

export interface SwiftSource {
  file: string;
  text: string;
}

const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/** `text` with comments and the contents of strings as blanks, so every offset stays the same. */
export function maskSwift(text: string): string {
  let out = '';
  let at = 0;
  const skipTo = (end: number) => {
    out += blank(text.slice(at, end));
    at = end;
  };
  /** The end of the string that opens at `start`, with the strings inside its interpolations. */
  const stringEnd = (start: number): number => {
    const [open, hashes, quotes] = /^(#*)("""|")/.exec(text.slice(start, start + 16))!;
    const close = quotes + hashes;
    for (let i = start + open.length; i < text.length; i++) {
      if (text.startsWith(close, i)) return i + close.length;
      if (quotes === '"' && text[i] === '\n') return i;
      if (!text.startsWith('\\' + hashes, i)) continue;
      i += hashes!.length + 1;
      if (text[i] !== '(') continue;
      for (let depth = 1; depth && ++i < text.length;) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        else if (text[i] === '"') i = stringEnd(i) - 1;
      }
    }
    return text.length;
  };
  while (at < text.length) {
    if (text.startsWith('//', at)) {
      const end = text.indexOf('\n', at);
      skipTo(end < 0 ? text.length : end);
    } else if (text.startsWith('/*', at)) {
      let end = at + 2;
      for (let depth = 1; depth && end < text.length;) {
        const step = text.startsWith('/*', end) ? 1 : text.startsWith('*/', end) ? -1 : 0;
        depth += step;
        end += step ? 2 : 1;
      }
      skipTo(end);
    } else if (/^#*"/.test(text.slice(at, at + 8))) skipTo(stringEnd(at));
    else out += text[at++];
  }
  return out;
}

/** Whether an `#if` holds in an iOS package; null when the source does not decide it. */
function holdsOnIos(condition: string): boolean | null {
  const known = condition
    .replace(/\bos\((\w+)\)/g, (_, os) => String(os === 'iOS'))
    .replace(/\bcanImport\((UIKit|SwiftUI|Foundation|BakeNativeKit)\)/g, 'true')
    .replace(/\bcanImport\((AppKit|Cocoa|BakeNativeAppKit|BakeNativeCore|BakeNativeApple)\)/g, 'false')
    .replace(/\s+/g, '');
  if (!/^(?:true|false|!|&&|\|\||[()])+$/.test(known)) return null;
  const side = (text: string): boolean => text.split('||').some((or) => or.split('&&').every((and) => and === 'true'));
  let value = known;
  for (let before = ''; before !== value;) {
    before = value;
    value = value
      .replace(/!true/g, 'false')
      .replace(/!false/g, 'true')
      .replace(/\(([^()]*)\)/g, (_, inner) => String(side(inner)));
  }
  return side(value);
}

/**
 * The code that iOS compiles, by the conditions `holdsOnIos` can decide. A branch it cannot decide stays in the
 * code, and `open` has its lines.
 */
function iosCode(masked: string): { code: string; open: Range[] } {
  const open: Range[] = [];
  /** `taken`: an earlier branch holds. `state`: the current branch. */
  const stack: { taken: boolean | null; state: boolean | null }[] = [];
  let code = '';
  for (const line of masked.split(/(?<=\n)/)) {
    const [, directive, condition = ''] = /^\s*#(if|elseif|else|endif)\b(.*)/.exec(line) ?? [];
    if (directive === 'if') {
      const state = holdsOnIos(condition);
      stack.push({ taken: state, state });
    } else if (directive === 'endif') stack.pop();
    else if (directive) {
      const branch = stack.at(-1);
      if (branch) {
        const own = directive === 'else' ? true : holdsOnIos(condition);
        if (branch.taken === true || own === false) branch.state = false;
        else if (branch.taken === null) branch.state = null;
        else branch.state = branch.taken = own;
      }
    }
    if (directive || stack.some((branch) => branch.state === false)) {
      code += blank(line);
      continue;
    }
    if (stack.some((branch) => branch.state === null)) open.push([code.length, code.length + line.length]);
    code += line;
  }
  return { code, open };
}

const PAIRS: Record<string, string> = { '{': '}', '(': ')', '<': '>' };

/** The offset after the bracket that closes the one at `start`. */
function closing(code: string, start: number): number {
  const [open, close] = [code[start]!, PAIRS[code[start]!]!];
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === open) depth++;
    // The arrow of a function type closes nothing.
    else if (code[i] === close && !(close === '>' && code[i - 1] === '-') && --depth === 0) return i + 1;
  }
  return code.length;
}

/** `text` split at the commas outside of every bracket. */
function topLevelParts(text: string): string[] {
  const parts = [''];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if ('([{<'.includes(char)) depth++;
    else if (')]}'.includes(char) || (char === '>' && text[i - 1] !== '-')) depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** `code` without what is inside braces. */
function outerCode(code: string): string {
  let out = '';
  let depth = 0;
  for (const char of code) {
    if (char === '}') depth--;
    out += depth > 0 && char !== '\n' ? ' ' : char;
    if (char === '{') depth++;
  }
  return out;
}

const MODIFIERS = /((?:@\w+(?:\([^()]*\))?|\b[a-z]\w*(?:\(\w+\))?)\s+)*$/;
const modifiersBefore = (code: string, at: number) => {
  // Modifiers stand on the line of the declaration, attributes also on the lines above.
  const before = code.slice(0, at);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  const above = /(?:^|\n)((?:[ \t]*@[^\n]*\n)*)$/.exec(before.slice(0, before.length - line.length));
  return `${above?.[1] ?? ''}${MODIFIERS.exec(line)?.[0] ?? ''}`;
};

type Range = [start: number, end: number];
const inside = (ranges: readonly Range[], at: number) => ranges.some(([start, end]) => start <= at && at < end);
/** `open`: the lines that the source does not decide (`iosCode`). */
type Body = { text: string; open: Range[] };

/** Whether `<Class>()` compiles: null when it does, else the reason. */
function whyNotCreated(bodies: readonly Body[], superclass: string | null): string | null {
  let declared = 0;
  const usable: string[] = [];
  for (const { text, open } of bodies) {
    const outer = outerCode(text);
    for (const match of outer.matchAll(/(?<![.\w])init\b\s*([?!]?)\s*(<?)[^(]*\(/g)) {
      if (inside(open, match.index)) return 'an `#if` that depends on the build has an `init` of it';
      declared++;
      const params = match.index + match[0].length - 1;
      const end = closing(outer, params);
      const effects = /^[^{\n]*/.exec(outer.slice(end))![0];
      if (match[1] || match[2]) continue;
      if (/\b(?:private|fileprivate)\b|@available\b/.test(modifiersBefore(outer, match.index))) continue;
      if (/\b(?:async|throws|rethrows|where)\b/.test(effects)) continue;
      const list = topLevelParts(outer.slice(params + 1, end - 1));
      if (list.every((param) => /[^=!<>]=(?!=)/.test(param))) usable.push(list.length ? 'defaults' : 'empty');
    }
  }
  if (usable.includes('empty') || usable.length === 1) return null;
  if (usable.length) return 'more than one `init` of it works without arguments';
  if (declared) return 'no `init` of it works without arguments';
  return superclass && superclass !== 'NSObject' ? `it inherits its \`init\` from ${superclass}` : null;
}

const PROTOCOLS = /^(?:BakeNativeModule|NativeModule|BakeNativeAnchoredModule|(?:@unchecked )?Sendable|\w+Spec)$/;

/** The module classes in `sources`, where `specs` has the names of the modules with a generated contract. */
export function readSwiftModules(sources: readonly SwiftSource[], specs: readonly string[] = []): SwiftModules {
  const files = sources.map(({ file, text }) => ({ file, text, ...iosCode(maskSwift(text)) }));
  const moduleOf = (conformance: string) => specs.find((name) => conformance === `${name}Spec`);
  const declares = (item: string) => item === 'BakeNativeModule' || item === 'NativeModule' || !!moduleOf(item);
  const heritageOf = (text = '') =>
    topLevelParts(text.replace(/\bwhere\b[^]*/, '')).map((item) =>
      item.replace(/\s+/g, ' ').replace(/^(@unchecked )?(?:\w+\.)+/, '$1'),
    );
  const TYPE =
    /\b(class|extension|struct|enum|actor)\s+(?!func\b|var\b|let\b|subscript\b)([\w.]+)\s*(<[^{]*?>)?\s*(?::([^{]*))?(?:\bwhere\b[^{]*)?\{/g;
  const types = files.flatMap((source) => {
    const outer = outerCode(source.code);
    return [...source.code.matchAll(TYPE)].map((match) => {
      const brace = match.index + match[0].length - 1;
      const end = closing(source.code, brace);
      return {
        file: source.file,
        kind: match[1]!,
        name: match[2]!,
        generic: !!match[3],
        nested: outer[match.index] !== match[0][0],
        modifiers: modifiersBefore(source.code, match.index),
        heritage: heritageOf(match[4]),
        original: source.text.slice(brace, end),
        body: {
          text: source.code.slice(brace + 1, end - 1),
          open: source.open.map(([from, to]): Range => [from - brace - 1, to - brace - 1]),
        },
        open: inside(source.open, match.index),
      };
    });
  });

  /** The JS name in the class itself: `static let name = "X"` or `Name("X")`. */
  const ownName = (type: (typeof types)[number]): string | undefined => {
    const code = maskSwift(type.original);
    const rule = type.heritage.includes('NativeModule')
      ? /(?<![.\w])Name\(/g
      : /\bstatic\s+(?:let|var)\s+name\b(?:\s*:\s*String)?\s*[={]/g;
    const names = [...code.matchAll(rule)].map(
      (match) => /^\s*(?:return\s+)?"([\w.-]+)"/.exec(type.original.slice(match.index + match[0].length))?.[1],
    );
    return names.length === 1 ? names[0] : undefined;
  };

  const found: (UnclearModule & { ok: boolean })[] = [];
  for (const type of types) {
    const conformance = type.heritage.find(declares);
    if (!conformance) continue;
    const module = moduleOf(conformance) ?? ownName(type) ?? null;
    const reason =
      type.kind !== 'class'
        ? type.kind === 'extension'
          ? 'an extension adds the module contract to it'
          : `it is ${type.kind === 'actor' || type.kind === 'enum' ? 'an' : 'a'} ${type.kind}, not a class`
        : type.nested
          ? 'it is inside another declaration'
          : type.generic
            ? 'it is generic'
            : type.open
              ? 'it is in an `#if` that depends on the build'
              : /\b(?:private|fileprivate)\b/.test(type.modifiers)
                ? 'it is private to its file'
                : /@available\b/.test(type.modifiers)
                  ? 'it has an `@available` condition'
                  : module === null
                    ? 'its source does not show one JavaScript name'
                    : whyNotCreated(
                        types
                          .filter((t) => t === type || (t.kind === 'extension' && t.name === type.name))
                          .map((t) => t.body),
                        PROTOCOLS.test(type.heritage[0]!) ? null : type.heritage[0]!,
                      );
    found.push({ module, className: type.name, file: type.file, reason: reason ?? '', ok: reason === null });
  }
  for (const name of specs) {
    if (found.some((entry) => entry.module === name)) continue;
    const file = files.find(({ code }) => new RegExp(`\\b${name}Spec\\b`).test(code));
    if (file)
      found.push({
        module: name,
        className: null,
        file: file.file,
        reason: `no class there implements ${name}Spec`,
        ok: false,
      });
  }
  const registered: RegisteredModule[] = [];
  const unclear: UnclearModule[] = [];
  for (const { ok, ...entry } of found) {
    const twins = found.filter((other) => entry.module !== null && other.module === entry.module);
    if (ok && twins.length === 1) registered.push({ module: entry.module!, className: entry.className! });
    else if (ok) {
      const names = [...new Set(twins.map((twin) => twin.className))].join(' and ');
      unclear.push({ ...entry, reason: `${entry.module} has more than one class (${names})` });
    } else unclear.push(entry);
  }
  return { registered: registered.sort((a, b) => (a.module < b.module ? -1 : 1)), unclear };
}
