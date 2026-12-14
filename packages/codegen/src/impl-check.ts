// The build's check of an app module's implementation against its spec (`bake build`, `bake check`),
// before any platform compiler runs: on a machine that cannot compile Swift or Kotlin (`bake check`
// of every target on Windows or Linux) the build still fails closed when an implementation no
// longer matches the spec. It reads the implementation files as text:
//
//   - some file declares the type that implements the generated contract: Swift `X: <Name>Spec`
//     (a class, struct or actor), Kotlin `class <Name>Module ... : <Name>Spec()`, Rust
//     `impl <Name>Spec for X`;
//   - every member of the spec is declared in one of them: Swift `func m(` / `var m` / `let m`,
//     Kotlin `fun m(` / `val m` / `var m`, Rust `fn m(` (snake_case).
//
// Types are the compiler's to check (the contract is generated from the spec, so a mistyped member
// does not compile); this check names what is missing and prints the contract's line for it.
import { kotlinSpec } from './specs/kotlin.ts';
import { rustSpec } from './specs/rust.ts';
import { swiftSpec } from './specs/swift.ts';
import { snake, type ModuleSpec, type ModuleSpecMember } from './specs/types.ts';

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Source text without comments and string literals (so a commented-out member does not count). */
export function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

/**
 * The declaration headers that `start` matches in `code`: from each match to the `{` that opens the
 * body at bracket depth 0 (a Kotlin constructor's default lambda `{ ... }` is inside parentheses).
 */
function headers(code: string, start: RegExp): string[] {
  const out: string[] = [];
  const re = new RegExp(start.source, 'g');
  for (let m: RegExpExecArray | null; (m = re.exec(code)); ) {
    let depth = 0;
    let i = m.index;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === '(' || c === '[' || c === '<') depth++;
      else if (c === ')' || c === ']' || (c === '>' && code[i - 1] !== '-')) depth = Math.max(0, depth - 1);
      else if (c === '{' && depth === 0) break;
    }
    out.push(code.slice(m.index, i));
  }
  return out;
}

/** Some declaration matching `start` has `adopts` in its header. */
const declares = (start: RegExp, adopts: RegExp) => ({
  test: (code: string) => headers(code, start).some((h) => adopts.test(h)),
});

interface LangCheck {
  conforms: (name: string) => { test: (code: string) => boolean };
  declares: (m: ModuleSpecMember) => RegExp;
  contract: (spec: ModuleSpec) => string;
  line: (m: ModuleSpecMember) => RegExp;
  expected: (name: string) => string;
}

const LANGS: Record<string, LangCheck> = {
  swift: {
    conforms: (name) =>
      declares(/\b(?:class|struct|actor|extension)\s+[\w.]+/, new RegExp(`:[^]*\\b${esc(name)}Spec\\b`)),
    declares: (m) =>
      m.kind === 'constant'
        ? new RegExp(`\\b(?:var|let)\\s+\`?${esc(m.name)}\`?\\b`)
        : new RegExp(`\\bfunc\\s+\`?${esc(m.name)}\`?\\s*\\(`),
    contract: (spec) => swiftSpec(spec, { imports: [] }),
    line: (m) =>
      m.kind === 'constant'
        ? new RegExp(`^\\s*var \`?${esc(m.name)}\`?:`)
        : new RegExp(`^\\s*func \`?${esc(m.name)}\`?\\(`),
    expected: (name) =>
      `a class, struct or actor that conforms to ${name}Spec (public final class ${name}Module: ${name}Spec)`,
  },
  kotlin: {
    conforms: (name) =>
      declares(new RegExp(`\\bclass\\s+${esc(name)}Module\\b`), new RegExp(`\\)?\\s*:[^]*\\b${esc(name)}Spec\\s*\\(`)),
    declares: (m) =>
      m.kind === 'constant'
        ? new RegExp(`\\b(?:val|var)\\s+\`?${esc(m.name)}\`?\\b`)
        : new RegExp(`\\bfun\\s+\`?${esc(m.name)}\`?\\s*\\(`),
    contract: (spec) => kotlinSpec(spec, 'com.bakenative.generated'),
    line: (m) =>
      m.kind === 'constant'
        ? new RegExp(`^\\s*abstract val \`?${esc(m.name)}\`?:`)
        : new RegExp(`^\\s*abstract (?:suspend )?fun \`?${esc(m.name)}\`?\\(`),
    expected: (name) => `class ${name}Module(...) : ${name}Spec()`,
  },
  rust: {
    conforms: (name) => declares(/\bimpl\b/, new RegExp(`\\b${esc(name)}Spec\\s+for\\b`)),
    declares: (m) => new RegExp(`\\bfn\\s+(?:r#)?${esc(snake(m.name))}\\s*\\(`),
    contract: (spec) => rustSpec(spec),
    line: (m) => new RegExp(`^\\s*fn (?:r#)?${esc(snake(m.name))}\\(`),
    expected: (name) => `impl ${name}Spec for YourType`,
  },
};

const TARGET_LANG: Record<string, string> = { ios: 'swift', mac: 'swift', android: 'kotlin', windows: 'rust' };

/**
 * What `files` ([{ path, text }]: one target's implementation files) lack against `spec` (the
 * parsed spec): [{ file, line, message }], empty when they match. `target`: ios | mac | android |
 * windows.
 */
export function implementationIssues(
  spec: ModuleSpec,
  files: readonly { path: string; text: string }[],
  target: string,
): { file: string; line: number; message: string }[] {
  const lang = TARGET_LANG[target];
  if (!lang || !files.length) return [];
  const L = LANGS[lang]!;
  const texts = files.map((f) => ({ path: f.path, code: stripComments(f.text) }));
  const issues: { file: string; line: number; message: string }[] = [];
  const conformsRe = L.conforms(spec.name);
  if (!texts.some((t) => conformsRe.test(t.code))) {
    issues.push({
      file: files[0]!.path,
      line: 1,
      message: `no ${target} implementation file declares ${L.expected(spec.name)}`,
    });
    return issues;
  }
  let contract: string[] | null = null;
  for (const m of spec.members) {
    const re = L.declares(m);
    if (texts.some((t) => re.test(t.code))) continue;
    contract ??= L.contract(spec).split('\n');
    const want = contract.find((l) => L.line(m).test(l))?.trim();
    issues.push({
      file: files[0]!.path,
      line: 1,
      message: `${spec.name}.${m.name} (${m.kind}) is not implemented${want ? `: the contract declares \`${want}\`` : ''}`,
    });
  }
  return issues;
}
