// The files `bake-native` carries for an app's own Intl library, used as an installed app uses them:
// from node_modules, with nothing of this repository (tools/check-scaffold.ts).
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const EXPORTS = ['bake_app_install_intl', 'bake_app_intl_jsi'];
/** Comparisons of a hash map's iterators in GCC's C++ library, which clang exports in spite of -fvisibility=hidden:
 * they name a JSI type and are no JSI. Android's C++ library has none (0 in a library built with the NDK). */
const STD_COMPARISON = /^_ZNSt8__detail(eq|ne)ERKNS_\d+_Node_iterator/;

/** What is wrong with a library whose dynamic symbols are `nm` (`<type> <name>` a line; `U` is undefined). */
export function intlLibrarySymbolIssues(nm: string): string[] {
  const symbols = nm
    .split('\n')
    .map((line) => line.trim().split(/\s+/).slice(-2))
    .filter((parts) => parts.length === 2)
    .map(([type, name]) => ({ type: type!, name: name! }));
  const defined = new Set(symbols.filter((s) => s.type !== 'U').map((s) => s.name.replace(/^_(?=bake_)/, '')));
  return [
    ...EXPORTS.filter((name) => !defined.has(name)).map((name) => `the Intl library does not export ${name}`),
    ...symbols
      .filter(({ name }) => /facebook|hermes/.test(name))
      .filter(({ type, name }) => type === 'U' || !STD_COMPARISON.test(name))
      .map(({ type, name }) => `the Intl library ${type === 'U' ? 'needs' : 'exports'} the JSI symbol ${name}`),
  ];
}

/** Builds the Intl library of `appDir` from its installed packages, with a stand-in for the FormatJS SDK. */
export async function buildPackedIntlLibrary(appDir: string): Promise<string[]> {
  // npm puts every package flat into the app's node_modules (the tarballs are overrides).
  const modules = realpathSync(join(appDir, 'node_modules'));
  const cli = join(modules, 'bake-native');
  const compiler = createRequire(join(cli, 'package.json')).resolve('@bake-native/compiler');
  if (!compiler.startsWith(modules)) throw new Error(`@bake-native/compiler is not the installed one: ${compiler}`);
  const { intlInstaller } = await import(pathToFileURL(compiler).href);

  const work = join(appDir, '.bake/packed-intl');
  mkdirSync(join(work, 'formatjs/hermes'), { recursive: true });
  const declaration = 'namespace formatjs { void installPluralRules(facebook::jsi::Runtime &rt); }\n';
  writeFileSync(join(work, 'formatjs/hermes/intl_pluralrules.h'), `#pragma once\n#include <jsi/jsi.h>\n${declaration}`);
  writeFileSync(
    join(work, 'adapter.cpp'),
    `#include <formatjs/hermes/intl_pluralrules.h>
void formatjs::installPluralRules(facebook::jsi::Runtime &rt) {
  throw facebook::jsi::JSError(rt, "the stand-in for FormatJS");
}
`,
  );
  writeFileSync(
    join(work, 'install.cpp'),
    intlInstaller(
      {
        sdk: work,
        version: '0',
        locales: ['ko'],
        apis: ['PluralRules'],
        packs: [{ kind: 'PluralRules', locale: 'ko', tags: ['ko'], json: '{}' }],
      },
      { library: true },
    ),
  );
  const library = join(work, 'libbakeapp-intl.so');
  const linux = process.platform === 'linux';
  execFileSync(
    'clang++',
    [
      '-std=c++17',
      '-shared',
      '-fPIC',
      '-fvisibility=hidden',
      '-fvisibility-inlines-hidden',
      '-DJSI_EXPORT=',
      // A symbol the library would need from the host is an error (macOS: always).
      ...(linux ? ['-Wl,--no-undefined'] : []),
      ...['native/intl', 'vendor/jsi'].flatMap((dir) => ['-I', join(cli, dir)]),
      '-I',
      work,
      join(work, 'install.cpp'),
      join(work, 'adapter.cpp'),
      join(cli, 'vendor/jsi/jsi/jsi.cpp'),
      '-o',
      library,
    ],
    { cwd: work, stdio: 'inherit' },
  );
  return intlLibrarySymbolIssues(
    execFileSync('nm', [linux ? '-D' : '-g', library], { encoding: 'utf8', maxBuffer: 16 << 20 }),
  );
}
