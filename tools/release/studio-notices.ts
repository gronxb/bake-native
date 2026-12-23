// The third-party notices of the website's own compiled and bundled files (docs/public).
//
//   node tools/release/studio-notices.ts --write   write the notices of docs/public/studio/bake-core.wasm next to it
//                                                  (docs/scripts/build-studio-wasm.ts, right after it built the file)
//   node tools/release/studio-notices.ts --check   check docs/public
//
// The notices of the wasm name its SHA-256: a file from another build does not pass with them.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkOutputNotices,
  NOTICES,
  NOTICES_JSON,
  sortComponents,
  writeOutputNotices,
  type NoticeComponent,
} from '../../packages/cli/src/notices.ts';
import { crateComponents, sourceMissing } from './crates.ts';
import { componentProblems, repo } from './licenses.ts';
import { rustStd } from './rust-std.ts';
import { bakeNativeComponent } from './third-party.ts';

const PUBLIC = join(repo, 'docs/public');
const WASM = 'bake-core.wasm';
/** Files a compiler or a bundler writes, and fonts. Sources, pictures, videos and data are not looked at. */
const COMPILED = /\.(wasm|js|mjs|cjs|woff2?|ttf|otf|eot)$/i;

/** A folder of the person or machine that built a file; build-studio-wasm.ts writes `~` in its place. */
const HOME_PATH = /\/Users\/[^/\0]+\/|\/home\/[^/\0]+\/|\/root\/|[A-Za-z]:[\\/]Users[\\/][^\\/\0]+[\\/]/;

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const title = (wasm: string) => `${WASM} (SHA-256 ${sha256(wasm)})`;

/** What docs/scripts/build-studio-wasm.ts links: the same inventory as for the native libraries. */
export function wasmComponents(): NoticeComponent[] {
  const components = [
    bakeNativeComponent([WASM]),
    ...crateComponents([
      {
        where: WASM,
        manifest: 'native/rust/Cargo.toml',
        pkg: 'bake-wasm',
        features: [],
        triples: ['wasm32-unknown-unknown'],
      },
    ]),
    ...rustStd([{ where: WASM, triples: ['wasm32-unknown-unknown'] }]),
  ];
  const problems = componentProblems(components, sourceMissing);
  if (problems.length)
    throw new Error(`third-party notices of ${WASM}:\n${problems.map((p) => `  ✗ ${p}`).join('\n')}`);
  return sortComponents(components);
}

export function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) yield* files(join(dir, entry.name));
    else yield join(dir, entry.name);
}

/**
 * What is wrong with the compiled and bundled files under `root`: [] when each has a THIRD_PARTY_NOTICES.txt in its
 * folder or in one above it, up to `root`, those notices are complete, and a .wasm file is the one they were made for
 * and names no home folder.
 */
export function publicProblems(root: string): string[] {
  const problems: string[] = [];
  const checked = new Set<string>();
  for (const file of files(root)) {
    if (!COMPILED.test(file)) continue;
    const name = relative(root, file).split(sep).join('/');
    // The path itself stays out of the message: logs are public too.
    if (file.endsWith('.wasm') && HOME_PATH.test(readFileSync(file, 'latin1')))
      problems.push(`${name} contains a home folder path of the machine that built it`);
    let dir = dirname(file);
    while (dir !== root && !existsSync(join(dir, NOTICES))) dir = dirname(dir);
    if (!existsSync(join(dir, NOTICES))) {
      problems.push(`${name} has no ${NOTICES} in its folder or above it`);
      continue;
    }
    if (!checked.has(dir)) {
      checked.add(dir);
      const at = relative(root, dir).split(sep).join('/') || '.';
      problems.push(...checkOutputNotices(dir).map((p) => `${at}: ${p.replaceAll(join(dir, sep), '')}`));
    }
    if (file.endsWith('.wasm') && !readFileSync(join(dir, NOTICES), 'utf8').includes(sha256(file)))
      problems.push(`${name} is not the file its notices were made for (SHA-256 ${sha256(file)})`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === '--write') {
    const studio = join(PUBLIC, 'studio');
    const components = wasmComponents();
    writeOutputNotices(studio, {
      title: title(join(studio, WASM)),
      generator: 'tools/release/studio-notices.ts (https://github.com/gronxb/bake-native)',
      components,
    });
    console.log(`✓ docs/public/studio/${NOTICES}, ${NOTICES_JSON}: ${components.length} components`);
  } else if (mode === '--check') {
    const problems = publicProblems(PUBLIC);
    for (const p of problems) console.error(`✗ docs/public/${p}`);
    if (problems.length) process.exit(1);
    console.log('✓ docs/public: every compiled or bundled file has its third-party notices');
  } else {
    console.error('usage: studio-notices.ts --write | --check');
    process.exit(2);
  }
}
