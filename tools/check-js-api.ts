#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packages = [
  'packages/core',
  'packages/cli',
  'packages/bundler-vite',
  'packages/compiler',
  'packages/codegen',
  'packages/debugger-frontend',
  'packages/plugin-rozenite',
  'packages/react',
  'packages/octane',
  'packages/screens',
  'packages/router-core',
  'packages/react-router',
  'packages/octane-router',
  'packages/testing-react',
  'packages/testing-octane',
  'packages/create-bake-app',
].map((dir) => {
  const manifest = new URL(`../${dir}/package.json`, import.meta.url);
  return { manifest, root: dirname(fileURLToPath(manifest)), pkg: JSON.parse(readFileSync(manifest, 'utf8')) };
});
const core = packages.find(({ pkg }) => pkg.name === '@bake-native/core')!;
const cli = packages.find(({ pkg }) => pkg.name === 'bake-native')!;
const compiler = packages.find(({ pkg }) => pkg.name === '@bake-native/compiler')!;
const { parseSync } = await import(pathToFileURL(createRequire(compiler.manifest).resolve('@tsrx/oxc/parser')).href);
const inventory = new URL('public-api.txt', core.manifest);

function reexportFile(file, source, types) {
  if (source.startsWith('.')) {
    const target = resolve(dirname(file), source);
    if (types && /\.[cm]?js$/.test(target)) {
      const declaration = target.replace(/\.([cm]?)js$/, '.d.$1ts');
      if (existsSync(declaration)) return declaration;
    }
    return target;
  }
  const dependency = packages.find(({ pkg }) => source === pkg.name || source.startsWith(`${pkg.name}/`));
  if (!dependency) throw new Error(`${file}: name the re-exports from ${source} explicitly`);
  const entry = dependency.pkg.exports[`.${source.slice(dependency.pkg.name.length)}`];
  const target = typeof entry === 'string' ? entry : (types && entry?.types) || entry?.default;
  if (!target) throw new Error(`${file}: name the re-exports from ${source} explicitly`);
  return resolve(dependency.root, target);
}

function symbols(file, types, seen = new Set()) {
  if (!/\.(?:[cm]?jsx?|[cm]?tsx?|tsrx)$/.test(file) || seen.has(file)) return [];
  seen.add(file);
  const parsed = parseSync(file, readFileSync(file, 'utf8'));
  if (parsed.errors.length) throw new Error(`${file}: ${parsed.errors.map(({ message }) => message).join('\n')}`);
  const names = new Set<string>();
  for (const { entries } of parsed.module.staticExports) {
    for (const entry of entries) {
      if (entry.exportName.kind === 'Default') names.add('default');
      if (entry.exportName.kind === 'Name') names.add(entry.exportName.name);
      if (entry.importName.kind === 'AllButDefault') {
        const source = entry.moduleRequest.value;
        for (const name of symbols(reexportFile(file, source, types), types, seen)) {
          if (name !== 'default') names.add(name);
        }
      }
    }
  }
  return [...names].sort();
}

function entryLines(root, name, target, types = false) {
  if (typeof target !== 'string') {
    return Object.entries(target).flatMap(([condition, value]) =>
      entryLines(root, `${name} (${condition})`, value, types || condition === 'types'),
    );
  }
  const file = resolve(root, target);
  // Read assets too, so a missing target fails the check.
  const names = symbols(file, types);
  if (!names.length) readFileSync(file);
  return [`${name} -> ${target}${names.length ? `: ${names.join(', ')}` : ''}`];
}

const helpEnv: Record<string, any> = { ...process.env, NO_COLOR: '1', COLUMNS: '4096' };
delete helpEnv.FORCE_COLOR;

// Each help page is its own CLI process; they run in parallel, a core each at most.
let helpSlots = Math.max(1, availableParallelism());
const helpQueue: Array<() => void> = [];
async function helpPage(args: string[]): Promise<string> {
  if (helpSlots > 0) helpSlots--;
  else await new Promise<void>((go) => helpQueue.push(go));
  try {
    return await new Promise((done, fail) =>
      execFile(process.execPath, args, { encoding: 'utf8', env: helpEnv, maxBuffer: 16 << 20 }, (err, stdout) =>
        err ? fail(err) : done(stdout),
      ),
    );
  } finally {
    const next = helpQueue.shift();
    if (next) next();
    else helpSlots++;
  }
}

async function cliLines(command, args = []): Promise<string[]> {
  const help = await helpPage([resolve(cli.root, cli.pkg.bin[command]), ...args, '--help']);
  const options = new Set();
  const commands = [];
  const usage = [];
  let inCommands = false;
  for (const line of help.split(/\r?\n/)) {
    if (line === 'Commands:') {
      inCommands = true;
      continue;
    }
    if (!line.startsWith('  ')) inCommands = false;
    if (inCommands) {
      const child = /^ {2}(\S+)/.exec(line)?.[1];
      if (child) commands.push(child);
    }
    const signature = /^(?:Usage: | {7})(\S.*)$/.exec(line)?.[1];
    if (signature?.startsWith(`${command} `)) usage.push(signature);
    if (/^ {2}-(?!\s)/.test(line)) {
      const term = line.trim().split(/ {2,}/)[0];
      for (const [, name] of term.matchAll(/(?:^|[ ,])(--?[\w-]+)(?=[ ,]|$)/g)) options.add(name);
    }
  }
  if (!help.includes('Usage: ')) throw new Error(`No usage in ${[command, ...args, '--help'].join(' ')}`);
  const label = [command, ...args].join(' ');
  const children = await Promise.all(
    commands.map((child) =>
      child === 'help' && args.length === 0 ? [`${label} help`] : cliLines(command, [...args, child]),
    ),
  );
  return [
    `${label}${options.size ? `: ${[...options].sort().join(' ')}` : ''}`,
    // The top-level signatures capture option placement even when detailed help repeats a parent
    // usage line (for instance, "inspect net route" prints the "inspect net" usage).
    ...(args.length === 1 ? usage.map((signature) => `usage ${signature}`) : []),
    ...children.flat(),
  ];
}

const RN_SHARED_ROOT = [
  'ActivityIndicator',
  'Alert',
  'AppState',
  'Chart',
  'CustomView',
  'Dimensions',
  'Image',
  'ImageBackground',
  'Keyboard',
  'KeyboardAvoidingView',
  'KeyboardStickyView',
  'Linking',
  'List',
  'Modal',
  'PixelRatio',
  'Platform',
  'Pressable',
  'SafeAreaView',
  'ScrollView',
  'Share',
  'StyleSheet',
  'Switch',
  'Text',
  'TextInput',
  'TouchableHighlight',
  'TouchableOpacity',
  'View',
  'useAlert',
  'useAppState',
  'useKeyboardState',
  'useWindowDimensions',
];

// React Native Tier 1 drop-in exports live only on @bake-native/react (reactNativeCompat: true).
const REACT_ONLY_RN_TIER1 = {
  default: new Set(['Animated', 'Appearance', 'SectionList', 'StatusBar', 'useColorScheme']),
  types: new Set([
    'Animated',
    'Appearance',
    'ColorSchemeName',
    'SectionList',
    'SectionListData',
    'SectionListHandle',
    'SectionListProps',
    'SectionListRenderItem',
    'StatusBar',
    'StatusBarProps',
    'StatusBarStyle',
    'useColorScheme',
  ]),
};

// JSX calls `createElement` of the import source for a `key` after a spread. Octane compiles its own JSX
// and calls nothing by that name.
const REACT_ONLY_JSX = new Set(['createElement']);

function assertAdapterRootParity() {
  const reactPkg = packages.find(({ pkg }) => pkg.name === '@bake-native/react');
  const octanePkg = packages.find(({ pkg }) => pkg.name === '@bake-native/octane');
  if (!reactPkg || !octanePkg) return;
  for (const condition of ['default', 'types'] as const) {
    const reactNames = new Set(
      symbols(resolve(reactPkg.root, reactPkg.pkg.exports['.'][condition]), condition === 'types'),
    );
    const octaneNames = new Set(
      symbols(resolve(octanePkg.root, octanePkg.pkg.exports['.'][condition]), condition === 'types'),
    );
    const allowedReactOnly = new Set([...REACT_ONLY_RN_TIER1[condition], ...REACT_ONLY_JSX]);
    const onlyInReact = [...reactNames].filter((n) => !octaneNames.has(n) && !allowedReactOnly.has(n)).sort();
    const onlyInOctane = [...octaneNames].filter((n) => !reactNames.has(n)).sort();
    if (onlyInReact.length || onlyInOctane.length) {
      const parts = [];
      if (onlyInReact.length) parts.push(`only in @bake-native/react: ${onlyInReact.join(', ')}`);
      if (onlyInOctane.length) parts.push(`only in @bake-native/octane: ${onlyInOctane.join(', ')}`);
      throw new Error(
        `@bake-native/react and @bake-native/octane root (${condition}) exports diverged: ${parts.join('; ')}`,
      );
    }
  }
}

function packageLines({ root, pkg }) {
  if ([cli.pkg.name, core.pkg.name, '@bake-native/react', '@bake-native/octane'].includes(pkg.name)) {
    for (const condition of ['types', 'default']) {
      const names = symbols(resolve(root, pkg.exports['.'][condition]), condition === 'types');
      const config = condition === 'types' ? ['defineConfig', 'BakeConfig'] : ['defineConfig'];
      for (const name of config) {
        if (names.includes(name) !== (pkg.name === cli.pkg.name))
          throw new Error(`${pkg.name} root (${condition}): only ${cli.pkg.name} must export ${name}`);
      }
    }
  }
  if (pkg.name === '@bake-native/react' || pkg.name === '@bake-native/octane') {
    const common = ['NativeModuleRegistry', 'webSpec', 'measureText', 'locale', 'transform', 'viewCommand'];
    for (const subpath of ['./ui', './ui/swift-ui']) {
      if (!pkg.exports[subpath]) throw new Error(`${pkg.name} must export ${subpath}`);
    }
    const ordinary = new Set([
      './rn',
      './native',
      './native-args',
      './list',
      './text',
      './locale',
      './transform',
      './views',
    ]);
    for (const entry of Object.keys(pkg.exports)) {
      if (ordinary.has(entry)) throw new Error(`${pkg.name}: export ${entry} helpers from the root`);
      if (entry.startsWith('./fonts/')) throw new Error(`${pkg.name}: register fonts in bake.config.ts`);
    }
    for (const condition of ['types', 'default']) {
      const names = symbols(resolve(root, pkg.exports['.'][condition]), condition === 'types');
      const missing = [...common, ...RN_SHARED_ROOT].filter((name) => !names.includes(name));
      if (missing.length) throw new Error(`${pkg.name} root (${condition}) is missing ${missing.join(', ')}`);
    }
  }
  const entries = Object.entries(pkg.exports)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([entry, target]) => {
      if (entry.includes('*')) throw new Error(`${pkg.name}: list the published targets of ${entry} explicitly`);
      return entryLines(root, entry, target);
    });
  const legacy = ['main', 'module', 'types'].flatMap((key) =>
    pkg[key] ? entryLines(root, key, pkg[key], key === 'types') : [],
  );
  const bins = Object.entries<any>(pkg.bin ?? {}).map(([command, target]) => {
    readFileSync(resolve(root, target));
    return `bin ${command} -> ${target}`;
  });
  return [pkg.name, ...entries, ...legacy, ...bins, ''];
}

assertAdapterRootParity();

const actual = [
  '# BakeNative package exports and bake help',
  '# Regenerate after review: pnpm --filter @bake-native/compiler --filter @bake-native/codegen --filter @bake-native/bundler-vite --filter @bake-native/debugger-frontend --filter bake-native --filter @bake-native/react --filter @bake-native/octane --filter create-bake-app build && node tools/check-js-api.ts --write',
  ...packages.flatMap(packageLines),
  ...(await Promise.all(Object.keys(cli.pkg.bin).sort().map(async (command) => (await cliLines(command)).sort()))).flat(),
  '',
].join('\n');

if (process.argv.includes('--write')) {
  writeFileSync(inventory, actual);
} else {
  const expected = readFileSync(inventory, 'utf8').replaceAll('\r\n', '\n');
  if (expected !== actual) {
    const difference = (a, b) => a.split('\n').filter((line) => !b.split('\n').includes(line));
    for (const line of difference(expected, actual)) console.error(`- ${line}`);
    for (const line of difference(actual, expected)) console.error(`+ ${line}`);
    console.error('BakeNative API changed. Review the diff before regenerating the public API inventory.');
    process.exitCode = 1;
  }
}
