#!/usr/bin/env node
// Android API levels: no call above MIN_SDK without a version check, except what
// tools/android-api/list.json lists. That list only shrinks, an entry that is no longer true fails, and
// so does an entry in the library.
//   node tools/check-android-api.ts              run Android Lint and compare with the list
//   node tools/check-android-api.ts --write      run Android Lint and write the list
//   node tools/check-android-api.ts --list-only  no Lint: nothing hides a call from Lint, and the list
//                                                has not grown since the merge base (--base <ref>)
// Lint checks against MIN_SDK (tools/android-api/lint.init.gradle); the minSdk we ship does not change.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { findHiddenApis, LINT_INPUT } from './android-api/hidden.ts';
import {
  compareWithList,
  describeList,
  findGrowth,
  findInLibrary,
  parseLintReport,
  parseList,
  repoPathOf,
  serializeList,
  toList,
  withoutApproved,
  type ApiFinding,
  type HiddenOnAndroid9,
} from './android-api/list.ts';
import { defaultBaseRef } from './check-repo-rules.ts';

/** Android 9: the version BakeNative is moving to (the shipped minSdk is still 29). */
const MIN_SDK = 28;
const LIST = 'tools/android-api/list.json';
const APPROVED = 'tools/android-api/android-9-hidden.json';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = join(root, '.bake-check/android-api');
const staged = join(work, 'registry');
const reports = join(work, 'reports');

const { values: options } = parseArgs({
  options: { write: { type: 'boolean' }, 'list-only': { type: 'boolean' }, base: { type: 'string' } },
});

/** Every registry module's Kotlin with its generated spec, laid out as :registry-modules reads it. */
async function stageRegistry(): Promise<void> {
  // Loaded here: codegen needs the built compiler, and --list-only runs without a build.
  const { kotlinSpec, parseModuleSpec } = await import('../packages/codegen/src/index.ts');
  const modules = join(root, 'registry/modules');
  const kotlin = join(staged, 'src/main/kotlin');
  const generated = join(kotlin, 'com/bakenative/generated');
  mkdirSync(generated, { recursive: true });
  for (const name of readdirSync(modules)) {
    const dir = join(modules, name);
    if (!existsSync(join(dir, 'module.json'))) continue;
    const files = readdirSync(dir);
    const sources = files.filter((file) => file.endsWith('.kt') && !file.endsWith('Test.kt'));
    if (!sources.length) continue;
    const specFile = files.find((file) => file.endsWith('.native.ts'));
    if (specFile && JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')).kind !== 'view') {
      const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
      writeFileSync(join(generated, `${spec.name}Spec.kt`), kotlinSpec(spec, 'com.bakenative.generated'));
    }
    mkdirSync(join(kotlin, 'app', name), { recursive: true });
    for (const file of sources) writeFileSync(join(kotlin, 'app', name, file), readFileSync(join(dir, file)));
  }
}

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function lint(project: string, tasks: string[]): void {
  run('sh', [
    'native/android/gradlew',
    '--project-dir',
    project,
    '--init-script',
    join(root, 'tools/android-api/lint.init.gradle'),
    '--no-configuration-cache',
    `-Pbakenative.lintMinSdk=${MIN_SDK}`,
    `-Pbakenative.lintOut=${reports}`,
    `-Pbakenative.registryModulesDir=${staged}`,
    ...tasks,
  ]);
}

async function findings(): Promise<ApiFinding[]> {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(reports, { recursive: true });
  await stageRegistry();
  run(process.execPath, ['examples/brownfield-modules.ts', 'android']);
  lint('native/android', [':bakenative:lintDebug', ':registry-modules:lintDebug']);
  lint('examples/android-brownfield', [':app:lintDebug']);
  const files = readdirSync(reports).filter((file) => file.endsWith('.xml'));
  for (const name of ['-bakenative.xml', '-registry-modules.xml', '-app.xml']) {
    if (!files.some((file) => file.endsWith(name))) throw new Error(`Lint wrote no report *${name}`);
  }
  return files.flatMap((file) =>
    parseLintReport(readFileSync(join(reports, file), 'utf8'), (path) => repoPathOf(path, root, staged)),
  );
}

/** Annotations, comments and settings that keep a newer API out of Lint's report. */
function hiddenApis(): string[] {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  }).split('\0');
  return files
    .filter(
      (file) => LINT_INPUT.test(file) && !/^(?:vendor|tools\/android-api)\//.test(file) && existsSync(join(root, file)),
    )
    .flatMap((file) =>
      findHiddenApis(file, readFileSync(join(root, file), 'utf8')).map(
        ({ line, match }) =>
          `${file}:${line}: ${match} hides newer APIs from Lint. Use a version check or @RequiresApi`,
      ),
    );
}

/** The list at the merge base, or null when the base has none yet. */
function listAtBase(ref: string): string | null {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const base = git('merge-base', 'HEAD', ref).trim();
  return git('ls-tree', '--name-only', base, '--', LIST).trim() ? git('show', `${base}:${LIST}`) : null;
}

function finish(problems: string[], ok: string): never {
  if (!problems.length) {
    console.log(ok);
    process.exit(0);
  }
  for (const problem of problems) console.error(problem);
  console.error(
    `\nBakeNative must run on API ${MIN_SDK}. Put a newer API behind a Build.VERSION.SDK_INT check with a working ` +
      `older branch. ${LIST} only shrinks: after a fix, remove its entry (node tools/check-android-api.ts --write).`,
  );
  process.exit(1);
}

const hidden = hiddenApis();
if (options['list-only']) {
  const list = parseList(readFileSync(join(root, LIST), 'utf8'));
  hidden.push(...findInLibrary(list));
  const ref = options.base ?? defaultBaseRef();
  let base: string | null;
  try {
    base = listAtBase(ref);
  } catch (error) {
    // Without history there is nothing to compare locally; CI's rules job has it and must compare.
    if (options.base || process.env.BAKE_CHECK_BASE || process.env.CI) throw error;
    finish(hidden, `Android API list: format ok, not compared (no merge base with ${ref})`);
  }
  finish(
    [...hidden, ...(base === null ? [] : findGrowth(parseList(base), list))],
    `Android API list: no growth against ${ref}`,
  );
}

if (hidden.length) finish(hidden, '');
const { findings: found, problems } = withoutApproved(
  await findings(),
  JSON.parse(readFileSync(join(root, APPROVED), 'utf8')) as HiddenOnAndroid9,
);
if (options.write) {
  writeFileSync(join(root, LIST), serializeList(toList(found)));
  console.log(`wrote ${LIST}`);
} else {
  const list = parseList(readFileSync(join(root, LIST), 'utf8'));
  finish(
    [...problems, ...findInLibrary(list), ...compareWithList(found, list)],
    [
      `Android API levels: no new use above API ${MIN_SDK}. ${found.length} known uses are still open:`,
      ...describeList(list),
    ].join('\n'),
  );
}
