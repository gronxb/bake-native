// Which Rust files a `cargo test` command compiles and runs: the manifests, the features, the targets, the
// module tree and each `cfg`, read without cargo. Pure: the manifests and the files come in as arguments.
// It reads only what our crates use. Anything else is an error, because a guess could count a test that
// does not run.
import { posix } from 'node:path';

type Table = Record<string, any>;

/** The part of TOML that our manifests use. Anything else is an error. */
export function parseToml(path: string, text: string): Table {
  const root: Table = {};
  let at = root;
  const into = (from: Table, names: readonly string[]): Table =>
    names.reduce((t, name) => [(t[name] ??= {})].flat().at(-1), from);
  const lines = text.replace(/("(?:[^"\\\n]|\\.)*")|#.*/g, (_, string) => string ?? '').split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n]!.trim();
    const number = n + 1;
    if (!line) continue;
    const header = /^(\[\[?)((?:[\w-]+|'[^']+')(?:\.(?:[\w-]+|'[^']+'))*)(\]\]?)$/.exec(line);
    if (header && header[1]!.length === header[3]!.length) {
      const names = header[2]!.match(/'[^']+'|[\w-]+/g)!.map((name) => name.replaceAll("'", ''));
      if (header[1] === '[') at = into(root, names);
      else (into(root, names.slice(0, -1))[names.at(-1)!] ??= []).push((at = {}));
      continue;
    }
    // An array may go on over the next lines.
    const count = (bracket: string) => line.replace(/"(?:[^"\\]|\\.)*"/g, '').split(bracket).length;
    while (count('[') > count(']') && n + 1 < lines.length) line += lines[++n]!.trim();
    const [, key, value] = /^([\w.-]+)\s*=\s*(.+)$/.exec(line) ?? [];
    try {
      const names = key!.split('.');
      const table = into(at, names.slice(0, -1));
      if (names.at(-1)! in table) throw new Error('set twice');
      const json = value!.replace(
        /("(?:[^"\\]|\\.)*")|([\w-]+)\s*=|,(?=\s*[\]}])/g,
        (_, string, name) => string ?? (name ? `"${name}":` : ''),
      );
      table[names.at(-1)!] = JSON.parse(json);
    } catch {
      throw new Error(`${path}:${number}: cannot read "${line.slice(0, 60)}"`);
    }
  }
  return root;
}

/** The systems that we know: x86_64 Linux, a Mac with Apple silicon and x86_64 Windows. */
export type CargoSystem = 'linux' | 'darwin' | 'win32';
const SYSTEMS: Record<CargoSystem, Record<string, string>> = {
  linux: { target_os: 'linux', target_vendor: 'unknown', target_env: 'gnu', target_arch: 'x86_64' },
  darwin: { target_os: 'macos', target_vendor: 'apple', target_env: '', target_arch: 'aarch64' },
  win32: { target_os: 'windows', target_vendor: 'pc', target_env: 'msvc', target_arch: 'x86_64' },
};
/** Every value that we know, so that a typing error is not taken for another system. */
const CFG_VALUES: Readonly<Record<string, readonly string[]>> = {
  target_os: ['android', 'ios', 'linux', 'macos', 'windows'],
  target_vendor: ['apple', 'pc', 'unknown'],
  target_env: ['', 'gnu', 'msvc'],
  target_arch: ['aarch64', 'arm', 'wasm32', 'x86_64'],
  target_pointer_width: ['32', '64'],
  panic: ['abort', 'unwind'],
};

/** Whether a `cfg` holds, by name and value. Throws for one it does not know. */
type Cfg = (name: string, value?: string) => boolean;

function cfgOf(system: CargoSystem, declared: ReadonlySet<string>, on: ReadonlySet<string>): Cfg {
  const values = { ...SYSTEMS[system], target_pointer_width: '64', panic: 'unwind' } as Record<string, string>;
  const windows = system === 'win32';
  // `docsrs`: docs.rs alone sets it.
  const flags: Record<string, boolean> = { test: true, debug_assertions: true, unix: !windows, windows, docsrs: false };
  return (name, value) => {
    if (value === undefined && Object.hasOwn(flags, name)) return flags[name]!;
    if (value !== undefined && name === 'feature' && declared.has(value)) return on.has(value);
    if (value !== undefined && CFG_VALUES[name]?.includes(value)) return values[name] === value;
    throw new Error(`unknown cfg ${name}${value === undefined ? '' : ` = "${value}"`}`);
  };
}

/** Reads one predicate at the start of `text`: whether it holds, and the text after it. */
export function readCfg(text: string, cfg: Cfg): { on: boolean; rest: string } {
  const [all, name, value, open] = /^\s*(\w+)\s*(?:=\s*"([^"]*)"|(\())?\s*/.exec(text) ?? [];
  if (!name) throw new Error(`cannot read the cfg "${text.trim()}"`);
  let rest = text.slice(all!.length);
  if (!open) return { on: cfg(name, value), rest };
  const inner: boolean[] = [];
  while (!rest.startsWith(')')) {
    const next = readCfg(rest, cfg);
    inner.push(next.on);
    rest = next.rest.replace(/^,\s*/, '');
    if (rest === next.rest && !rest.startsWith(')')) throw new Error(`cannot read the cfg "${text.trim()}"`);
  }
  rest = rest.slice(1).trimStart();
  if (name === 'any') return { on: inner.includes(true), rest };
  if (name === 'all') return { on: !inner.includes(false), rest };
  if (name === 'not' && inner.length === 1) return { on: !inner[0], rest };
  throw new Error(`unknown cfg ${name}()`);
}

const STRING = String.raw`"(?:[^"\\]|\\[\s\S])*"`;
const LITERAL = String.raw`\bb?r(#*)"[\s\S]*?"\1|${STRING}|'(?:[^'\\\n]|\\(?:u\{\w+\}|x\w\w|.))'`;
/** A `main` that only prints: what a test with its own `main` has on a system where it cannot run. */
const IDLE_MAIN =
  String.raw`\bfn\s+main\s*\(\s*\)\s*\{(?:\s|;` + String.raw`|\be?print(?:ln)?!\s*\((?:[^()"]|${STRING})*\))*\}`;
const RUST_TOKEN = new RegExp(
  LITERAL +
    String.raw`|(#!?\[(?:[^[\]"]|${STRING}|\[(?:[^[\]"]|${STRING})*\])*\]|#!?\[|\bmod\s+\w+|${IDLE_MAIN}|\bfn\s+\$?\w+|\binclude!\s*\(\s*"[^"]*"|\bcfg_(?:if|select)!|\bmacro_rules!\s*\w+|[{};])`,
  'g',
);

/** Comments of Rust can stand in each other. */
function withoutComments(text: string): string {
  const next = new RegExp(String.raw`\/\/.*|\/\*|${LITERAL}`, 'g');
  let out = '';
  let from = 0;
  for (let m = next.exec(text); m; m = next.exec(text)) {
    if (!m[0].startsWith('/')) continue;
    out += `${text.slice(from, m.index)} `;
    from = next.lastIndex;
    for (let depth = m[0] === '/*' ? 1 : 0; depth && from < text.length; from++) {
      const two = text.slice(from, from + 2);
      if (two === '/*' || two === '*/') {
        depth += two === '/*' ? 1 : -1;
        from++;
      }
    }
    next.lastIndex = from;
  }
  return out + text.slice(from);
}

/**
 * The attributes, modules, functions, includes, macros and braces of a Rust file, without comments and strings.
 * Of the macros only those that the file does not use: their tests do not exist. A use in another file is not seen,
 * and a macro that uses itself counts as used.
 */
export const rustTokens = (text: string): string[] => {
  const code = withoutComments(text);
  return [...code.matchAll(RUST_TOKEN)].flatMap(([, , token]) => {
    const macro = token && /^macro_rules!\s*(\w+)/.exec(token)?.[1];
    return !token || (macro && new RegExp(String.raw`\b${macro}!`).test(code)) ? [] : [token];
  });
};

/** The Rust files of the repository and their `rustTokens`. */
export interface Sources {
  readonly has: (file: string) => boolean;
  readonly tokens: (file: string) => readonly string[];
}

/**
 * Follows the modules of a target from its root file. Returns whether the target has a `main` of its own that
 * is compiled and does more than print, and each test with its path in the crate and whether
 * `cargo test` runs it: compiled and not `#[ignore]`.
 */
export function walkRust(root: string, cfg: Cfg, { has, tokens }: Sources) {
  const tests: { file: string; name: string; on: boolean }[] = [];
  let main = false;
  const walk = (file: string, folder: string, path: readonly string[], parentOn: boolean): void => {
    const blocks = [{ on: parentOn, path, folder }];
    let attributes: string[] = [];
    const fail = (why: string): never => {
      throw new Error(`${file}: ${why}`);
    };
    const holds = (attribute: string): boolean => {
      const [, kind, body] = /^#!?\[\s*(cfg|cfg_attr)\s*\(([\s\S]*)\)\s*\]$/.exec(attribute) ?? [];
      if (!kind) return true;
      try {
        const { on, rest } = readCfg(body!, cfg);
        if (kind === 'cfg' && /^,?\s*$/.test(rest)) return on;
        if (kind === 'cfg_attr' && !/\b(?:cfg|ignore|path|test)\b/.test(rest)) return true;
      } catch (e) {
        fail((e as Error).message);
      }
      return fail(`cannot read ${attribute}`);
    };
    const list = tokens(file);
    for (const [i, token] of list.entries()) {
      const here = blocks.at(-1) ?? fail('its braces do not match');
      const word = token.split(/\s+/)[1]!;
      if (token === '#[' || token === '#![') fail('cannot read an attribute');
      if (/^cfg_\w+!$/.test(token)) fail(`cannot read ${token}, use #[cfg]`);
      if (token.startsWith('#![')) here.on &&= holds(token);
      else if (token.startsWith('#[')) attributes.push(token);
      else if (token.startsWith('fn')) {
        if (/^fn\s+main$/.test(token) && !here.path.length && here.on && attributes.every(holds)) main = true;
        if (attributes.some((a) => /^#\[\s*(?:\w+::)*test\b/.test(a))) {
          const ignored = attributes.some((a) => /^#\[\s*ignore\b/.test(a));
          const on = here.on && !ignored && attributes.every(holds);
          tests.push({ file, name: [...here.path, word].join('::'), on });
        }
      } else if (token.startsWith('include!')) {
        const target = posix.join(posix.dirname(file), /"(.*)"/.exec(token)![1]!);
        if (here.on && target.endsWith('.rs')) walk(target, posix.dirname(target), here.path, true);
      } else if (token.startsWith('mod')) {
        const on = here.on && attributes.every(holds);
        const next = { on, path: [...here.path, word], folder: `${here.folder}/${word}` };
        // `mod` with braces opens a block, `mod` with `;` names a file.
        if (list[i + 1] === '{') blocks.push(next);
        else if (on) {
          const given = attributes.flatMap((a) => /^#\[\s*path\s*=\s*"([^"]+)"/.exec(a)?.[1] ?? [])[0];
          const from = blocks.length > 1 ? here.folder : posix.dirname(file);
          const files = given ? [posix.join(from, given)] : [`${next.folder}.rs`, `${next.folder}/mod.rs`];
          const target = files.find(has) ?? fail(`no file for the module ${word}`);
          walk(target, given ? posix.dirname(target) : next.folder, next.path, true);
        }
      } else if (token === '{' && !/^mod\b/.test(list[i - 1] ?? '')) {
        const unused = list[i - 1]?.startsWith('macro_rules!');
        blocks.push({ ...here, on: here.on && !unused && attributes.every(holds) });
      } else if (token === '}') blocks.pop();
      if (!token.startsWith('#')) attributes = [];
    }
    if (blocks.length !== 1) fail('its braces do not match');
  };
  walk(root, posix.dirname(root), [], true);
  return { main, tests };
}

/** A target whose tests `cargo test` runs: the library, a program or a file of `tests/`. */
interface CargoTarget {
  readonly kind: 'lib' | 'bin' | 'test';
  readonly name: string;
  readonly path: string;
  readonly test: boolean;
  /** Without the harness of Rust the file has its own `main`. With it, nothing calls a `main`. */
  readonly harness: boolean;
  readonly needs: readonly string[];
}

/** The targets of a package, named in the manifest or found by their place. `rust` are all .rs files. */
export function cargoTargets(manifest: string, toml: Table, rust: readonly string[]): CargoTarget[] {
  const dir = posix.dirname(manifest);
  const out = new Map<string, CargoTarget>();
  const add = (kind: CargoTarget['kind'], path: string, given: Table = {}) =>
    out.set(path, {
      kind,
      name: given.name ?? posix.basename(path.replace(/\/main\.rs$/, ''), '.rs'),
      path,
      test: given.test !== false,
      harness: given.harness !== false,
      needs: given['required-features'] ?? [],
    });
  const own = rust.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1));
  for (const [kind, place] of [
    ['bin', /^src\/(?:main|bin\/[^/]+(?:\/main)?)\.rs$/],
    ['test', /^tests\/[^/]+(?:\/main)?\.rs$/],
  ] as const) {
    if (toml.package?.[`auto${kind}s`] !== false) for (const f of own) if (place.test(f)) add(kind, `${dir}/${f}`);
    for (const given of toml[kind] ?? [])
      add(kind, posix.join(dir, given.path ?? `${kind === 'bin' ? 'src/bin' : 'tests'}/${given.name}.rs`), given);
  }
  const lib = toml.lib?.path ?? 'src/lib.rs';
  if (own.includes(lib)) add('lib', `${dir}/${lib}`, toml.lib);
  return [...out.values()];
}

/** Reads a `cargo test` command. Refuses an option it does not know: it could change what is compiled. */
function cargoRun(args: readonly string[]) {
  const run = { manifest: '', packages: [] as string[], features: [] as string[], targets: [] as string[] };
  const flags = new Set<string>();
  const end = args.includes('--') ? args.indexOf('--') : args.length;
  for (let i = 1; i < end; i++) {
    const a = args[i]!;
    if (a === '--manifest-path') run.manifest = args[++i]!;
    else if (a === '-p') run.packages.push(args[++i]!);
    else if (a === '--test') run.targets.push(args[++i]!);
    else if (a === '--features') run.features.push(...args[++i]!.split(','));
    // It inherits `test`: with debug assertions.
    else if (a === '--profile' && args[i + 1] === 'unit-perf') i++;
    else if (['--workspace', '--lib', '--no-default-features', '--locked', '-q'].includes(a)) flags.add(a);
    else throw new Error(`cargo ${args.join(' ')}: unknown option ${a}`);
  }
  // What follows `--` goes to the tests. `--skip` and `--ignored` would change which of them run.
  const rest = args.slice(end + 1);
  const unknown = rest.find(
    (a) => a.startsWith('-') && !/^--(?:exact|nocapture|show-output|test-threads=\d+)$/.test(a),
  );
  if (unknown) throw new Error(`cargo ${args.join(' ')}: unknown option ${unknown}`);
  return { ...run, flags, names: rest.filter((a) => !a.startsWith('-')), exact: rest.includes('--exact') };
}

/** The Rust files of which `cargo <args>` compiles and runs a test. `manifests` holds every Cargo.toml by its path. */
export function rustFilesRun(
  args: readonly string[],
  system: CargoSystem,
  manifests: ReadonlyMap<string, Table>,
  rust: readonly string[],
  sources: Sources,
): Set<string> {
  const run = cargoRun(args);
  const manifestOf = (path: string): Table => {
    const toml = manifests.get(path);
    if (!toml) throw new Error(`${path}: no such manifest`);
    return toml;
  };
  const { workspace } = manifestOf(run.manifest);
  const { members = [], exclude = [] }: Record<string, string[]> = workspace ?? {};
  // A package outside every workspace is tested by itself.
  const alone = !workspace && !run.packages.length && !run.flags.has('--workspace');
  const chosen = alone
    ? [run.manifest]
    : [...manifests].flatMap(([path, toml]) => {
        const dir = posix.relative(posix.dirname(run.manifest), posix.dirname(path));
        const member = members.some((m) => m === dir || m === `${posix.dirname(dir)}/*`);
        if (member && exclude.some((e) => `${dir}/`.startsWith(`${e}/`)))
          throw new Error(`${path}: the workspace names it in members and in exclude`);
        return member && (run.flags.has('--workspace') || run.packages.includes(toml.package.name)) ? [path] : [];
      });
  if (!chosen.length || (run.packages.length && chosen.length !== run.packages.length))
    throw new Error(`cargo ${args.join(' ')}: its packages are not in the workspace`);

  // Cargo builds each package once, with every feature that one of its users asks for.
  const features = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const none = cfgOf(system, new Set(), new Set());
  const visit = (path: string, asked: readonly string[], defaults: boolean, dev: boolean): void => {
    const toml = manifestOf(path);
    const declared: Record<string, string[]> = toml.features ?? {};
    const on = features.get(path) ?? new Set<string>();
    features.set(path, on);
    const tables: Table[] = [toml];
    for (const [key, table] of Object.entries<Table>(toml.target ?? {})) {
      const { on: holds, rest } = readCfg(/^cfg\((.*)\)$/.exec(key)?.[1] ?? '', none);
      if (rest) throw new Error(`${path}: cannot read [target.'${key}']`);
      if (holds) tables.push(table);
    }
    const uses = tables.flatMap((t) => [t.dependencies, dev && t['dev-dependencies']].filter(Boolean));
    const follow = (use: any): void => {
      if (!use.path) return;
      const manifest = posix.join(posix.dirname(path), use.path, 'Cargo.toml');
      visit(manifest, use.features ?? [], use['default-features'] !== false, false);
    };
    const enable = (feature: string): void => {
      if (on.has(feature)) return;
      if (!declared[feature]) throw new Error(`${path}: has no feature "${feature}"`);
      on.add(feature);
      for (const item of declared[feature]) {
        const [name, more] = item.replace(/^dep:/, '').split(/\??\//);
        const used = uses.map((table) => table[name!]).filter(Boolean);
        if (more && used.some((use) => use.path)) throw new Error(`${path}: cannot read the feature "${item}"`);
        if (item.startsWith('dep:')) used.forEach(follow);
        else if (!more) enable(item);
      }
    };
    if (defaults && declared.default) enable('default');
    asked.forEach(enable);
    if (visited.has(`${path} ${dev}`)) return;
    visited.add(`${path} ${dev}`);
    for (const table of uses) for (const use of Object.values<any>(table)) if (!use.optional) follow(use);
  };
  for (const path of chosen) visit(path, run.features, !run.flags.has('--no-default-features'), true);

  const found = new Set<string>();
  const missing = new Set(run.targets);
  for (const path of chosen) {
    const toml = manifestOf(path);
    const on = features.get(path)!;
    // An optional dependency is a feature too.
    const optional = Object.entries<any>(toml.dependencies ?? {}).flatMap(([name, use]) =>
      use.optional ? [name] : [],
    );
    const cfg = cfgOf(system, new Set([...Object.keys(toml.features ?? {}), ...optional]), on);
    for (const target of cargoTargets(path, toml, rust)) {
      if (run.flags.has('--lib') && target.kind !== 'lib') continue;
      // Cargo runs a target with `test = false` only by its name.
      if (run.targets.length ? target.kind !== 'test' || !run.targets.includes(target.name) : !target.test) continue;
      if (!target.needs.every((f) => on.has(f))) continue;
      missing.delete(target.name);
      const { main, tests } = walkRust(target.path, cfg, sources);
      const named = (test: string) =>
        !run.names.length || run.names.some((n) => (run.exact ? n === test : test.includes(n)));
      for (const t of tests) if (t.on && named(t.name)) found.add(t.file);
      // A program with its own `main`, or a root file that only names modules. A file with neither runs nothing, and
      // so does a `main` that only prints on this system.
      const runs = (main && !target.harness) || tests.some((t) => t.on);
      if (target.kind === 'test' && runs && !run.names.length && !tests.some((t) => t.file === target.path))
        found.add(target.path);
    }
  }
  if (missing.size) throw new Error(`cargo ${args.join(' ')}: cannot run the test ${[...missing].join(', ')}`);
  return found;
}
