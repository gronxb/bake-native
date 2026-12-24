// Does `BakePaintSpan.box()` give the same in an optimized build as in one without optimization? On a Mac, no simulator:
//   node check.mjs <repository> <new output folder> [--bisect] [--simulator=<id of a booted one>]
// It compiles the repository's own decoder, up to its UIKit part, and compares every field. It changes nothing in the
// repository. --bisect looks for the first optimizer pass after which the result differs.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const simulator = process.argv.find((a) => a.startsWith('--simulator='))?.slice(12);
const target = simulator
  ? [
      '-target',
      'arm64-apple-ios16.0-simulator',
      '-sdk',
      spawnSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).stdout.trim(),
    ]
  : [];
const [repo, out] = process.argv.slice(2, 4).map((p) => resolve(p));
const bisect = process.argv.includes('--bisect');
if (existsSync(out)) throw new Error(`${out} exists. Name a new folder.`);
mkdirSync(out, { recursive: true });
const here = dirname(fileURLToPath(import.meta.url));
const headers = join(repo, 'native/rust/apple/Sources/CBakeNativeRust/include');

const replace = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`not exactly once in the source: ${from}`);
  return text.replace(from, () => to);
};
// Each one changes a copy, to see what the fault needs. None of them is a repair.
const variants = {
  asis: (s) => s,
  // The flag as `box()` itself sees it, directly before it returns.
  traced: (s) => replace(s, '    return box\n', '    print("INSIDE \\(box.hasInlinePaint)")\n    return box\n'),
  nooptional: (s) =>
    replace(
      replace(s, 'func box() -> BakeBoxPaint? {', 'func box() -> BakeBoxPaint {'),
      'else { return nil }\n        var colors',
      'else { return BakeBoxPaint() }\n        var colors',
    ),
  flagfirst: (s) =>
    replace(
      replace(s, '  var hasInlinePaint = false\n', ''),
      'struct BakeBoxPaint {\n',
      'struct BakeBoxPaint {\n  var hasInlinePaint = false\n',
    ),
  // The same three numbers without a range in the `switch`.
  norange: (s) => replace(s, 'case 11...13:', 'case 11, 12, 13:'),
  noedges: (s) => replace(s, '  var edges: BakePaintEdges?\n', '  var edges: BakePaintEdges? { get { nil } set {} }\n'),
};
const FILES = ['BakePaintApplier', 'BakeInlinePaint', 'BakeViewGeometryLogic', 'BakeTextTypography'];
const source = (file) =>
  readFileSync(join(repo, `native/uikit/Sources/${file}.swift`), 'utf8').replaceAll('\r\n', '\n');
// The repaired source has a plain result and `isValid`. The variants that ask what the fault needs fit the old one only.
const repaired = source('BakePaintApplier').includes('func box() -> BakeBoxPaint {');
const valid = `func valid(_ span: BakePaintSpan) -> Bool { ${repaired ? 'span.isValid' : 'span.box() != nil'} }\n`;

function sources(variant) {
  const dir = join(out, variant);
  mkdirSync(dir, { recursive: true });
  for (const file of FILES) {
    let text = source(file).split('\n#if canImport(UIKit)')[0] + '\n';
    if (file === 'BakePaintApplier') text = variants[variant](text);
    writeFileSync(join(dir, `${file}.swift`), text);
  }
  for (const file of ['Dump.swift', 'main.swift']) cpSync(join(here, file), join(dir, file));
  writeFileSync(join(dir, 'Form.swift'), valid);
  return [...FILES, 'Dump', 'Form', 'main'].map((f) => join(dir, `${f}.swift`));
}

/** The keyboard's two results are optional too. A program of its own, because its source is another file. */
function keyboardSources() {
  const dir = join(out, 'keyboard');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'BakeRootLayoutLogic.swift'),
    source('BakeRootLayoutLogic').split('\n#if canImport(UIKit)')[0] + '\n',
  );
  cpSync(join(here, 'Keyboard.swift'), join(dir, 'main.swift'));
  return ['BakeRootLayoutLogic', 'main'].map((f) => join(dir, `${f}.swift`));
}

function compile(variant, name, flags) {
  const binary = join(out, variant, name);
  const args = ['swiftc', '-swift-version', '6', ...target, '-I', headers, ...flags, '-o', binary];
  args.push(...(variant === 'keyboard' ? keyboardSources() : sources(variant)));
  const built = spawnSync('xcrun', args, { encoding: 'utf8', timeout: 180_000 });
  if (built.status !== 0) return { error: (built.stderr || String(built.error)).slice(0, 3000) };
  const run = spawnSync(simulator ? 'xcrun' : binary, simulator ? ['simctl', 'spawn', simulator, binary] : [], {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 1 << 28,
  });
  writeFileSync(`${binary}.txt`, run.stdout + run.stderr);
  return {
    text: run.stdout,
    status: run.status,
    signal: run.signal,
    stderr: run.stderr.slice(0, 2000),
    built: built.stderr,
  };
}
const lines = (r) => r.text.split('\n').filter((l) => !l.startsWith('INSIDE'));

function compare(variant, name, flags, reference) {
  const r = compile(variant, name, flags);
  if (r.error) return console.log(`${variant} ${name}: DOES NOT COMPILE\n${r.error}`);
  if (r.status !== 0) return console.log(`${variant} ${name}: exit ${r.status} ${r.signal ?? ''}\n${r.stderr}`);
  const a = lines(reference),
    b = lines(r);
  const bad = b.filter((l, i) => l !== a[i]);
  console.log(`${variant} ${name}: ${bad.length} of ${b.length} lines differ, ${b.find((l) => l.startsWith('WRONG'))}`);
  // Which fields differ, and how often.
  const fields = {};
  b.forEach((l, i) => {
    const y = (a[i] ?? '').split(/ \| | (?=\w+=)/);
    l.split(/ \| | (?=\w+=)/).forEach(
      (x, k) => x !== y[k] && (fields[x.split('=')[0]] = (fields[x.split('=')[0]] ?? 0) + 1),
    );
  });
  if (bad.length) console.log('  fields:', JSON.stringify(fields), '\n  first:', bad[0].slice(0, 160));
  if (variant === 'traced') {
    const count = (t) => ['true', 'false'].map((v) => `${v} ${t.split(`INSIDE ${v}`).length - 1}`).join(', ');
    console.log(`  inside box(): ${count(r.text)}; without optimization: ${count(reference.text)}`);
  }
}

console.log(spawnSync('xcrun', ['swiftc', '--version'], { encoding: 'utf8' }).stdout.trim());
const O = ['-O', '-wmo'];
console.log(`box() is ${repaired ? 'plain' : 'optional'}`);
for (const variant of [...(repaired ? ['asis', 'traced'] : Object.keys(variants)), 'keyboard']) {
  const reference = compile(variant, 'none', ['-Onone']);
  if (reference.error || reference.status !== 0) {
    console.log(`${variant} none: FAILED\n${reference.error ?? reference.stderr}`);
    continue;
  }
  if (variant === 'asis')
    console.log(
      lines(reference)
        .filter((l) => /^(LAYOUT|WRONG)/.test(l))
        .join('\n'),
    );
  compare(variant, 'speed', O, reference);
  if (variant === 'keyboard') {
    compare(variant, 'speed-files', ['-O'], reference);
    compare(variant, 'size', ['-Osize', '-wmo'], reference);
  }
  if (variant !== 'asis') continue;
  compare(variant, 'speed-files', ['-O'], reference);
  compare(variant, 'size', ['-Osize', '-wmo'], reference);
  compare(variant, 'speed-address', [...O, '-sanitize=address'], reference);
  // What the two halves of the compiler made of it: is the write of the flag gone in the first or in the second?
  for (const [kind, file] of [
    ['-emit-sil', 'speed.sil'],
    ['-emit-ir', 'speed.ll'],
  ]) {
    spawnSync('xcrun', [
      'swiftc',
      '-swift-version',
      '6',
      ...target,
      '-I',
      headers,
      ...O,
      kind,
      '-o',
      join(out, variant, file),
      ...sources(variant),
    ]);
  }
  if (!bisect) continue;
  const good = lines(reference).join('\n');
  for (const [half, flag] of [
    ['Swift', '-sil-opt-pass-count'],
    ['LLVM', '-opt-bisect-limit'],
  ]) {
    const right = (n) => {
      const r = compile(variant, 'bisect', [...O, '-Xllvm', `${flag}=${n}`]);
      if (r.error || r.status !== 0) throw new Error(`${half} at ${n}: ${r.error ?? r.stderr}`);
      return lines(r).join('\n') === good;
    };
    try {
      let low = 0,
        high = 1 << 20;
      if (!right(low)) {
        console.log(`${half}: wrong even with none of its passes`);
        continue;
      }
      if (right(high)) {
        console.log(`${half}: right with ${high} passes, so this option does not show it`);
        continue;
      }
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (right(middle)) low = middle;
        else high = middle;
      }
      console.log(`${half}: right after ${low} passes, wrong after ${high}`);
      const names = compile(variant, 'bisect', [
        ...O,
        '-Xllvm',
        `${flag}=${high}`,
        ...(half === 'Swift' ? ['-Xllvm', '-sil-print-pass-name'] : []),
      ]);
      const log = join(out, `${half}-passes.txt`);
      writeFileSync(log, names.built ?? names.error);
      console.log(
        `  last passes, all in ${log}:\n${(names.built ?? '').trim().split('\n').slice(-3).join('\n').slice(0, 900)}`,
      );
    } catch (error) {
      console.log(`${half}: no answer. ${error.message.slice(0, 600)}`);
    }
  }
}
