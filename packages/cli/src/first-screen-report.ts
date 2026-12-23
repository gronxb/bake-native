// The errors of a bake whose first render read values a baked first screen cannot know
// (first-screen.js FirstScreenReads), one per place in the app's sources:
//
//   src/Feed.tsrx:2:18: error: the first render reads Date.now() [en, ko]
//       2 |   const posted = Date.now();
//         |                  ^^^^^^^^^^
//     in App > Feed
//     fix: keep a default in state and set the real value in an effect, … ; or set bake: false
//     in bake.config.ts (…) (first-screen-read).
//
// The same read at the same place in several locales' bakes is one error listing them.

import { formatImportChain, isVendorPath, packageNameFromPath } from '@bake-native/compiler';

export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

export interface StackFrame {
  name: string;
  line: number;
  column: number;
}

export interface FirstScreenError {
  file: string;
  line: number;
  column: number;
  id: string;
  message: string;
}

/** The fix for a read of `what`: where its default goes, by kind. */
export function fixFor(what: string, strong = false): string {
  const out = 'or set bake: false in bake.config.ts (this app then has no baked first screen)';
  if (/^(?:Dimensions\.get|PixelRatio\.)/.test(what))
    return `fix: lay the first screen out with flex and percentages, which follow the device's window, and read ${what} (or useWindowDimensions()) only after the first commit, in an effect or an event handler; the bake renders in a made-up window, so the size it would read is not the device's${strong ? '' : `; ${out}`}`;
  if (strong)
    return what.startsWith('props.') || what === 'host.props'
      ? 'fix: read a named prop with a deterministic parameter default in a function root and use the host value after the first commit'
      : 'fix: render a deterministic initial value or a pending screen and read the runtime value in an effect after the first commit';
  const key = /^(?:host\.)?props\.(.+)$/.exec(what)?.[1];
  if (key)
    return `fix: take it as a root component parameter with a default, export function App({ ${key} = … }): the host's value follows right after the first commit; ${out}`;
  if (what === 'host.props')
    return `fix: take the props as root component parameters with defaults, export function App({ id = … }); ${out}`;
  if (/^String\.prototype\.(localeCompare|toLocaleUpperCase|toLocaleLowerCase)\(\)$/.test(what))
    return `fix: sort or map case in an effect after the first render, or use a deterministic form in the first render: a code point comparison, (a, b) => (a < b ? -1 : a > b ? 1 : 0), or toUpperCase() / toLowerCase(); the device's locale and ICU decide ${what.slice(17, -2)}; ${out}`;
  if (what.startsWith('hasNative('))
    return `fix: keep false in state for the first screen and look the module up in an effect, const [has, setHas] = useState(false); useEffect(() => setHas(${what}), []); ${out}`;
  const read = what.startsWith('native.') ? `${what.slice(7)}(…)` : '…';
  return `fix: keep a default in state and set the real value in an effect, const [v, setV] = useState(…); useEffect(() => setV(${read}), []); or make it async and wait in an @pending branch (@try { … } @pending { … }; in .tsx, <Suspense fallback>); ${out}`;
}

/** Local time of a date: the device's zone decides it, the build knows only UTC. */
const ZONE_FIX =
  "fix: show it from an effect, after the first screen, or format it in UTC by hand (getUTCHours(), toISOString()); it follows the device's time zone, which the build does not know";

/** Who read a value while a module loaded or inside a package, and the fix. `chain`: from an app file to the
 *  package that reads, null when the app itself does. */
function sourceLines(what: string, load: boolean, chain: readonly string[] | null): string[] {
  const effect = `fix: read ${what} in an effect, after the first screen`;
  if (!chain) return ['read while the module loads, and the value is on the first screen', effect];
  const hops = formatImportChain(chain).split(' -> ');
  const path = hops.join(' -> ');
  if (!load) {
    return [
      `read by the package ${hops.at(-1)} (${path})`,
      `fix: show what the package makes of ${what} only after the first screen, from state that an effect sets`,
    ];
  }
  return [
    `read while the package ${hops.at(-1)} loads, and the value is on the first screen (${path})`,
    `${effect}; when only the package can change that, load it there: useEffect(() => { import('${hops[1]}').then(…) }, []) instead of the import in ${chain[0]}`,
  ];
}

/** `FirstScreenPropReads: [...]` (the root's prop reads, bake-frame) in a bake's output, or []. */
export function parsePropReads(text: unknown): any[] {
  const m = /FirstScreenPropReads: (\[.*\])/.exec(String(text ?? ''));
  try {
    return m ? JSON.parse(m[1]) : [];
  } catch {
    return [];
  }
}

/** `FirstScreenReads: [...]` in a failed bake's output, or null. */
export function parseReads(text: unknown): any[] | null {
  const m = /FirstScreenReads: (\[.*\])/.exec(String(text ?? ''));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** Hermes / V8 stack lines: `at Name (app.js:12:34)` → { name, line, column }. V8 names a method
 *  called under another key `at Name [as key] (…)`. */
export function stackFrames(stack: unknown): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const m of String(stack).matchAll(
    /at (?:([\w$.<>-]+)(?: \[as [^\]\s]+\])? )?\(?(?:address at )?[^\s()]*?(?:app|chunks\/app-main)\.js:(\d+):(\d+)\)?/g,
  )) {
    frames.push({ name: m[1] ?? '', line: Number(m[2]), column: Number(m[3]) });
  }
  return frames;
}

const appSource = (file: string): boolean =>
  !/(^|\/)(node_modules|\.bake|packages\/(?:core|octane|react))\//.test(file) && file !== 'app.js';

/** A package of the app, not a renderer or BakeNative: those read on behalf of the app. */
const inPackage = (file = ''): boolean =>
  isVendorPath(file) &&
  !/^(?:react|octane|scheduler|bake-native|@bake-native\/.*)$/.test(packageNameFromPath(file) ?? '');

/**
 * `bakes`: [{ locale, text }] (a failed bake's output per locale; locale null without locales).
 * `where(line, column)`: an app.js position in the sources ({ file, line, column }).
 * `lineOf(file, line)`: that source line's text ('' when unknown).
 * Returns bake build errors ({ file, line, column, id, message }), in source order.
 */
export function firstScreenErrors(
  bakes: { locale?: string | null; text: unknown }[],
  where: (line: number, column: number) => SourceLocation | null | undefined,
  lineOf: (file: string, line: number) => string,
  strong = false,
  fallback: SourceLocation = { file: 'app.js', line: 1, column: 1 },
  chainOf: (file: string) => string[] | null = () => null,
): FirstScreenError[] {
  const byPlace = new Map<
    string,
    { at: SourceLocation; what: string; path: string[]; locales: string[]; load?: boolean; kind?: 'value' | 'zone' }
  >();
  for (const { locale, text } of bakes) {
    for (const read of parseReads(text) ?? []) {
      const mapped = stackFrames(read.stack)
        .map((f) => ({ ...f, at: where(f.line, f.column) }))
        .filter((f): f is StackFrame & { at: SourceLocation } => Boolean(f.at));
      const frames = mapped.filter((f) => appSource(f.at.file));
      // A package can read with no line of the app on the stack: name its own.
      const at = frames[0]?.at ?? (inPackage(mapped[0]?.at.file) ? mapped[0]!.at : undefined) ?? fallback;
      // The components on the JS stack at the read, outermost first: the one that read it (a
      // component's children render after it returns, so its parents are not on the stack).
      const path: string[] = [];
      for (const f of [...frames].reverse()) {
        const name = f.name.replace(/^Object\./, '');
        if (/^[A-Z][\w$]*$/.test(name) && path[path.length - 1] !== name) path.push(name);
      }
      const key = `${at.file}:${at.line}:${at.column}:${read.what}`;
      const entry = byPlace.get(key) ?? {
        at,
        what: read.what,
        path,
        locales: [] as string[],
        load: read.load,
        kind: read.kind,
      };
      if (locale && !entry.locales.includes(locale)) entry.locales.push(locale);
      byPlace.set(key, entry);
    }
  }
  // `new Date(Date.now()).getFullYear()`: once Date.now() is refused, the local time of its stand-in says nothing.
  const refused = new Set([...byPlace.values()].filter((e) => !e.kind).map((e) => `${e.at.file}:${e.at.line}`));
  return [...byPlace.values()]
    .filter((e) => !e.kind || !refused.has(`${e.at.file}:${e.at.line}`))
    .sort((a, b) => a.at.file.localeCompare(b.at.file) || a.at.line - b.at.line || a.at.column - b.at.column)
    .map(({ at, what, path, locales, load, kind }) => {
      const code = lineOf(at.file, at.line).replace(/\s+$/, '');
      const lines = [`the first render reads ${what}${locales.length ? ` [${locales.join(', ')}]` : ''}`];
      if (code) {
        const gutter = `    ${at.line} | `;
        lines.push(gutter + code);
        // ^^^ under the read: from its column to the end of the expression's first word.
        const rest = code.slice(at.column - 1);
        const width = Math.max(1, /^[\w$.]+(\(\))?/.exec(rest)?.[0].length ?? 1);
        lines.push(' '.repeat(gutter.length - 2) + '| ' + ' '.repeat(Math.max(0, at.column - 1)) + '^'.repeat(width));
      }
      if (path.length) lines.push(`  in ${path.join(' > ')}`);
      const chain = chainOf(at.file);
      const [why, fix] = load || chain ? sourceLines(what, Boolean(load), chain) : ['', fixFor(what, strong)];
      if (why) lines.push(`  ${why}`);
      lines.push(`  ${kind === 'zone' && !chain ? ZONE_FIX : fix} (first-screen-read).`);
      return { file: at.file, line: at.line, column: at.column, id: 'first-screen-read', message: lines.join('\n') };
    });
}

/**
 * The root component's props a baked first screen cannot know: a key its first parameter
 * destructures without a default, and a key the first render read (`propReads`: per locale,
 * bake-frame's FirstScreenPropReads) that no parameter default covers. `params`: fail-closed.ts
 * rootPropParams of the bundle; `lookups`: { at(offset), where(line, column), lineOf(file, line) }.
 */
export function rootPropErrors(
  params:
    | { keys?: { name: string; hasDefault: boolean; start: number }[]; whole?: boolean; start?: number }
    | null
    | undefined,
  propReads: { locale?: string | null; reads: { key: string; stack?: string }[] }[],
  lookups: {
    at: (offset: number) => SourceLocation | null | undefined;
    where: (line: number, column: number) => SourceLocation | null | undefined;
    lineOf: (file: string, line: number) => string;
  },
  strong = false,
): FirstScreenError[] {
  const errors: FirstScreenError[] = [];
  const declared = new Map((params?.keys ?? []).map((k) => [k.name, k]));
  for (const k of params?.keys ?? []) {
    if (k.hasDefault) continue;
    const at = lookups.at(k.start) ?? { file: 'src/App.tsrx', line: 1, column: 1 };
    const code = lookups.lineOf(at.file, at.line).replace(/\s+$/, '');
    const lines = [
      `the root component's prop ${k.name} has no default, and a baked first screen renders without the host's props`,
    ];
    if (code) lines.push(`    ${at.line} | ${code}`);
    lines.push(`  ${fixFor(`props.${k.name}`, strong)} (first-screen-read).`);
    errors.push({
      file: at.file,
      line: at.line,
      column: at.column,
      id: 'first-screen-read',
      message: lines.join('\n'),
    });
  }
  // Keys read another way (props.name, a rest element): a read is a missing default.
  const bakes = propReads
    .map(({ locale, reads }) => ({
      locale,
      reads: reads.filter((r) => !declared.has(r.key)).map((r) => ({ what: `props.${r.key}`, stack: r.stack })),
    }))
    .filter((b) => b.reads.length);
  const text = (b: { reads: { what: string; stack?: string }[] }): string =>
    `FirstScreenReads: ${JSON.stringify(b.reads)}`;
  // Reads with no frame in the app's sources are the renderer's own (it looks at props too).
  errors.push(
    ...firstScreenErrors(
      bakes.map((b) => ({ locale: b.locale, text: text(b) })),
      lookups.where,
      lookups.lineOf,
      strong,
    ).filter((e) => e.file !== 'app.js'),
  );
  return errors;
}
