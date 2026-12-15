import { themeValues, type BakeTheme } from './themes.ts';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reporter, type Reporter } from '../../cli/src/terminal.ts';
import * as ops from '../../codegen/src/registry/operations.ts';
import { starterDependencies } from './starter-dependencies.ts';
import {
  RENDERERS,
  TEMPLATES,
  canonicalTemplate,
  templateName,
  type BakeRenderer,
  type BakeTemplate,
} from './templates.ts';

export type BakeTarget = 'web' | 'ios' | 'android' | 'mac' | 'windows';
export const TARGETS: readonly BakeTarget[] = ['web', 'ios', 'android', 'mac', 'windows'];
export { RENDERERS, TEMPLATES, type BakeRenderer, type BakeTemplate };

/** The registry modules a new app starts with (`bake add`, from the official registry). */
export const DEFAULT_MODULES = ['clipboard', 'linking', 'share', 'haptics'];

/** Where the prebuilt Apple runtime is unpacked in an app, relative to its root. */
const APPLE_RUNTIME_DIR = '.bake/native/bakenative';
const SCREENS_SPEC = 'BakeNativeScreen.native.ts';

export const APP_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
export const APP_ID_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

const here = dirname(fileURLToPath(import.meta.url));
export const packageRoot = existsSync(join(here, 'templates')) ? here : dirname(here);
export const repo = resolve(packageRoot, '../..');
const templatesRoot = join(packageRoot, 'templates');

const hasMobileHost = (targets: readonly BakeTarget[]) => targets.includes('ios') || targets.includes('android');

export interface CreateOptions {
  name: string;
  targets: BakeTarget[];
  renderer: BakeRenderer;
  template: BakeTemplate;
  theme?: BakeTheme;
  dir?: string;
  appId?: string;
  registry?: string;
  bakenative?: string;
}

interface PackageMeta {
  core: { name: string; version: string };
  cli: { name: string; version: string };
  react: { name: string; version: string; react: string; reactDom: string; reactTypes: string };
  octane: { name: string; version: string; octane: string; oxc: string };
  tools: { typescript: string };
  shadcn: {
    tailwindcss: string;
    tailwindPostcss: string;
    postcss: string;
    baseUi: string;
    lucide: string;
    cva: string;
    clsx: string;
    tailwindMerge: string;
  };
}

function readMeta(): PackageMeta {
  return JSON.parse(readFileSync(join(packageRoot, 'dist/meta.json'), 'utf8'));
}

/** A source checkout: create-bake-app is packages/create-bake-app of a repository with the Rust core.
 *  An npm install is not: the app then depends on the published @bake-native/* versions from the registry. */
export const checkout = () => existsSync(join(repo, 'native/rust/Cargo.toml'));

/**
 * The BakeNative checkout the native hosts build against (absolute, forward slashes): `--bakenative`
 * (it must have the root Package.swift), else the checkout this CLI runs from, else `bakenative`
 * next to the app.
 */
export function bakeNativePath(o: Pick<CreateOptions, 'bakenative'>, dest: string) {
  if (o.bakenative) {
    const dir = resolve(o.bakenative);
    if (!existsSync(join(dir, 'Package.swift')))
      throw new Error(`--bakenative ${dir}: not a BakeNative checkout (no Package.swift)`);
    return realpathSync(dir).replaceAll('\\', '/');
  }
  return (checkout() ? realpathSync(repo) : resolve(dest, '../bakenative')).replaceAll('\\', '/');
}

/**
 * The iOS host links the prebuilt Apple runtime instead of a checkout: create-bake-app is installed
 * from npm and no `--bakenative` names one.
 */
export const prebuiltApple = (o: Partial<Pick<CreateOptions, 'bakenative'>>) => !o.bakenative && !checkout();

/** The host folder of each target that has one. */
export const HOST_DIRS: Partial<Record<BakeTarget, string>> = {
  ios: 'ios',
  mac: 'macos',
  android: 'android',
  windows: 'windows',
};

interface TargetText {
  name: string;
  row: string;
  prebuiltRow?: string;
  layout?: string;
  script?: [string, string];
  packageScript?: [string, string];
}

const TARGET_TEXT: Record<BakeTarget, TargetText> = {
  web: {
    name: 'the web',
    row: '| Web | `pnpm web` | Starts the HMR dev server (`pnpm web -- --release` serves the production build; `pnpm build:web` writes `dist/web`). |',
    script: ['build:web', 'bake build --target web'],
  },
  ios: {
    name: 'iOS',
    row: '| iOS | `pnpm ios` (macOS, Apple silicon) | `pnpm build:ios` creates an app for Simulator. `pnpm package:ios` exports an XCFramework. |',
    layout:
      'ios/               XcodeGen project (BakeNativeKit / BakeNativeRootView) that shows the bundle full screen',
    script: ['build:ios', 'bake package ios --standalone'],
    packageScript: ['package:ios', 'bake package ios'],
  },
  android: {
    name: 'Android',
    row: '| Android | `pnpm android` | `pnpm build:android` creates an APK. `pnpm package:android` exports a feature AAR. |',
    layout: 'android/           Gradle app (one Activity with a BakeNativeRootView)',
    script: ['build:android', 'bake package android --standalone'],
    packageScript: ['package:android', 'bake package android'],
  },
  mac: {
    name: 'macOS',
    row: '| macOS | `pnpm mac` (macOS, Apple silicon) | Runs with HMR (`pnpm mac -- --release` runs Release; `pnpm build:mac` packages `dist/standalone/__SWIFT_NAME__.app`). |',
    prebuiltRow:
      '| macOS | `pnpm mac` (macOS, Apple silicon) | Runs with the prebuilt GPUI host and HMR (`pnpm mac -- --release` runs Release; `pnpm build:mac` packages `dist/standalone/__SWIFT_NAME__.app`). |',
    layout: 'macos/             Optional Cargo GPUI host project (only needed for custom Rust GPUI views)',
    script: ['build:mac', 'bake package desktop --target mac --viewport 640x480__LINK_BAKENATIVE__'],
  },
  windows: {
    name: 'Windows',
    row: '| Windows | `pnpm windows` (Windows x64) | Runs with HMR (`pnpm windows -- --release` runs Release; `pnpm build:windows` packages `dist/standalone/windows/__SWIFT_NAME__.exe`). |',
    prebuiltRow:
      '| Windows | `pnpm windows` (Windows x64) | Runs with the prebuilt GPUI host and HMR (`pnpm windows -- --release` runs Release; `pnpm build:windows` packages `dist/standalone/windows/__SWIFT_NAME__.exe`). |',
    layout: 'windows/           Optional Cargo GPUI host project (only needed for custom Rust GPUI views)',
    script: ['build:windows', 'bake package desktop --target windows --viewport 640x480__LINK_BAKENATIVE__'],
  },
};

export interface TemplateMetadata {
  label: string;
  hint: string;
  summary: string;
  entryDesc: (renderer: BakeRenderer) => string;
  layout: (renderer: BakeRenderer) => string;
  configBlock: string;
}

const SHADCN_WEB_ONLY_CONFIG = `  fonts: ['geist'],
  css: {
    // Tailwind v4 rules that native targets do not draw yet. Each target leaves out what it rejects.
    webOnly: [
      '::file-selector-button',
      '::placeholder',
      '::-webkit-*',
      ':-moz-*',
      ':host',
      'tab-size',
      'font-feature-settings',
      'font-variation-settings',
      'text-indent',
      'resize',
      'appearance: button',
      'clip-path',
      'container',
      'container-type',
      'container-name',
      'text-underline-offset',
      'field-sizing',
      'cursor: text',
      'cursor: not-allowed',
      'list-style-type',
      'text-wrap',
      'font-variant-numeric',
      '::selection',
      'scroll-margin-block',
      'scroll-padding-block',
      'mix-blend-mode',
      'background-blend-mode',
      '@container',
    ],
  },`;

export const TEMPLATE_INFO: Record<(typeof TEMPLATES)[number], TemplateMetadata> = {
  blank: {
    label: 'blank',
    hint: 'Hello World with a counter, docs and examples',
    summary: 'a Hello World screen with a counter and links to the docs and examples',
    entryDesc: () => 'replace this file to remove the entire starter screen',
    layout: () => '',
    configBlock: '',
  },
  router: {
    label: 'router',
    hint: 'Three tabs with independent navigation and native headers',
    summary: 'a three-tab router starter with separate histories and native headers',
    entryDesc: (renderer) => 'the routes (@bake-native/' + renderer + '-router) and Header on each screen',
    layout: () => '',
    configBlock: '',
  },
  shadcn: {
    label: 'shadcn',
    hint: 'Tailwind v4 + shadcn/ui starter (Button, Card, Badge)',
    summary: 'a Tailwind v4 and shadcn/ui starter',
    entryDesc: (renderer) =>
      renderer === 'react'
        ? 'the dashboard with project filters, chart and theme switch'
        : 'the app: Tailwind v4 + shadcn/ui Card, Badge and Button starter',
    layout: (renderer) =>
      [
        'postcss.config.ts   Tailwind v4 PostCSS plugin (@tailwindcss/postcss)',
        ...(renderer === 'react'
          ? [
              'components.json     shadcn/ui CLI configuration (Base UI, Nova)',
              'src/dashboard/      project data, navigation, activity and project list',
            ]
          : []),
        'src/lib/utils.ts    cn() class merging helper',
        'src/components/ui/  Button, Card and Badge components',
      ].join('\n'),
    configBlock: SHADCN_WEB_ONLY_CONFIG,
  },
};

/** "a", "a and b", "a, b and c" */
const prose = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

function bakeNativeNote(targets: BakeTarget[], prebuilt: boolean) {
  if (!prebuilt) return 'It uses the BakeNative checkout at `__BAKENATIVE__` (Hermes and the native libraries).';
  const apple = targets.filter((t) => t === 'ios');
  const lines: string[] = [];
  if (apple.length)
    lines.push(
      `The iOS host links the prebuilt BakeNative runtime that \`bake-native\` installs on a Mac with\nApple silicon (\`@bake-native/toolchain-darwin-arm64\`). \`pnpm build:ios\` unpacks it to \`.bake/native/bakenative\`, the\nSwift package \`ios/project.yml\` depends on: no BakeNative checkout, Rust or Hermes build.`,
    );
  if (targets.includes('android'))
    lines.push(
      'The Android CLI uses the runtime bundled with `bake-native` when there is no checkout at `__BAKENATIVE__`. Set `BAKE_ANDROID_MAVEN` to use a different Maven repository.',
    );
  const desktop = targets.filter((t) => t === 'mac' || t === 'windows');
  if (desktop.length)
    lines.push(
      `The ${prose(desktop.map((t) => TARGET_TEXT[t].name))} ${desktop.length === 1 ? 'target runs and packages' : 'targets run and package'} with the prebuilt GPUI desktop host installed by \`bake-native\` (\`@bake-native/toolchain-darwin-arm64\` / \`@bake-native/toolchain-win32-x64\`): no BakeNative checkout or Hermes build is needed. Custom and registry desktop native modules compile automatically as dynamic plugins; a BakeNative checkout is only needed for custom Rust GPUI views.`,
    );
  return lines.join('\n\n');
}

function targetValues(targets: BakeTarget[], prebuilt: boolean, renderer: BakeRenderer) {
  const hosts = targets.filter((t) => HOST_DIRS[t]);
  const dirs = hosts.map((t) => `\`${HOST_DIRS[t]}/\``);
  const builds = hosts.map((t) => `\`pnpm build:${t}\``);
  return {
    TARGETS: `[${targets.map((t) => `'${t}'`).join(', ')}]`,
    TARGET_LIST: targets.map((t) => `\`${t}\``).join(', '),
    TARGET_NAMES: prose(targets.map((t) => TARGET_TEXT[t].name)),
    TARGET_ROWS: targets.map((t) => (prebuilt && TARGET_TEXT[t].prebuiltRow) || TARGET_TEXT[t].row).join('\n'),
    BAKENATIVE_NOTE: bakeNativeNote(targets, prebuilt),
    HOST_LAYOUT: targets.flatMap((t) => TARGET_TEXT[t].layout ?? []).join('\n'),
    HOSTS_NOTE: hosts.length
      ? `Run the host build (${prose(builds)}) before opening a native project. It writes the bundle to \`dist/<target>\` and the native module sources to \`.bake/native/<target>\`.`
      : '',
    SCREENS_NOTE: hasMobileHost(targets)
      ? `Import \`ScreenStack\` from \`@bake-native/${renderer}/screens\`. Pass the app's ordered entries as \`screens\`, render each with \`renderScreen\`, and remove the matching key in \`onDismiss\` after native back. The mobile hosts install one stack per root and share one runtime. Register additional native modules on that root before loading the bundle. See the [screens package guide](https://github.com/gronxb/bake-native/tree/main/packages/screens) for transition templates and deferred entry.`
      : '',
    HOSTS_BULLET: hosts.length
      ? `- The native ${hosts.length === 1 ? 'project' : 'projects'} (${dirs.join(', ')}) load the bundle that \`bake build\` writes to\n  \`dist/<target>\`; their build scripts copy it in.`
      : '',
  };
}

/** The values a template's `__KEY__` placeholders take. */
export function templateValues(
  o: Pick<CreateOptions, 'name' | 'appId'> &
    Partial<Pick<CreateOptions, 'bakenative' | 'targets' | 'renderer' | 'template' | 'theme'>>,
  dest = resolve(o.name),
) {
  const words = o.name.split('-').filter(Boolean);
  const appId = o.appId ?? `com.example.${words.join('')}`;
  const product = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  const inCheckout = checkout();
  const prebuilt = prebuiltApple(o);
  const renderer: BakeRenderer = o.renderer ?? 'react';
  const template = canonicalTemplate(o.template ?? 'blank');
  const starter = templateName(renderer, template);
  const templateInfo = TEMPLATE_INFO[template];
  const meta = readMeta();
  const bakenative = bakeNativePath({ bakenative: o.bakenative }, dest);
  const targets = TARGETS.filter((t) => (o.targets ?? TARGETS).includes(t));
  return {
    ...themeValues(starter, o.theme),
    DESIGN_GUIDANCE:
      starter === 'react-shadcn'
        ? '- Keep the Base UI Nova styling, Geist type and Lucide icons. Reuse the light and dark tokens in `src/styles.css`.\n  Keep primary actions in the chosen accent and use coral, mint and violet for project and status cues.\n  Check compact and wide layouts. Pair browser-only primitives with a native implementation in a .native.tsx file.'
        : '',
    NAME: o.name,
    TEMPLATE: template,
    STARTER: starter,
    TEMPLATE_SUMMARY:
      starter === 'react-shadcn' ? 'a shadcn/ui dashboard with Base UI, Nova and Tailwind v4' : templateInfo.summary,
    TEMPLATE_ENTRY_DESC: templateInfo.entryDesc(renderer),
    TEMPLATE_LAYOUT: templateInfo.layout(renderer),
    TEMPLATE_CONFIG: templateInfo.configBlock,
    RENDERER: renderer,
    RENDERER_NAME: renderer === 'react' ? 'React' : 'Octane',
    RENDERER_PACKAGE: renderer === 'react' ? meta.react.name : meta.octane.name,
    RENDERER_VERSION: inCheckout
      ? `link:${join(repo, 'packages', renderer).replaceAll('\\', '/')}`
      : renderer === 'react'
        ? meta.react.version
        : meta.octane.version,
    FRAMEWORK_VERSION: renderer === 'react' ? meta.react.react : meta.octane.octane,
    REACT_DOM: meta.react.reactDom,
    REACT_TYPES: meta.react.reactTypes,
    TYPESCRIPT: meta.tools.typescript,
    APP_ENTRY: renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx',
    COMPILER: renderer === 'octane' ? '  compiler: { strong: true },' : '',
    TITLE: words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' '),
    SWIFT_NAME: product,
    MAC_RESOURCE_BUNDLE: `${product}_${product}`,
    APP_ID: appId,
    APP_CONFIG: targets.some((target) => target !== 'web')
      ? [
          '  app: {',
          `    appId: '${appId}',`,
          ...(hasMobileHost(targets) ? ["    icon: './assets/icon.png',"] : []),
          ...(targets.includes('mac') ? ["    mac: { icon: './assets/icon.icns' },"] : []),
          ...(targets.includes('windows') ? ["    windows: { icon: './assets/icon.ico' },"] : []),
          '  },',
        ].join('\n')
      : '',
    IOS_EDGE_TO_EDGE: template === 'router' ? '    rootView.ignoresSafeArea = true' : '',
    ANDROID_EDGE_TO_EDGE: template === 'router' ? '            ignoresSafeArea = true' : '',
    BAKENATIVE: bakenative,
    BAKENATIVE_SWIFT: prebuilt ? `../${APPLE_RUNTIME_DIR}` : bakenative,
    BAKENATIVE_SWIFT_FROM: prebuilt
      ? `bake-native's prebuilt runtime, unpacked to ${APPLE_RUNTIME_DIR} by the host build`
      : 'your BakeNative checkout',
    LINK_BAKENATIVE: prebuilt ? '' : ` --bakenative "${bakenative}"`,
    BAKENATIVE_VERSION: meta.core.version,
    BAKENATIVE_CORE: inCheckout ? `link:${join(repo, 'packages/core').replaceAll('\\', '/')}` : meta.core.version,
    BAKENATIVE_CLI: inCheckout ? `link:${join(repo, 'packages/cli').replaceAll('\\', '/')}` : meta.cli.version,
    OXC: meta.octane.oxc,
    ...targetValues(targets, prebuilt, renderer),
    ...(template === 'router'
      ? {
          SCREENS_NOTE:
            'In `__APP_ENTRY__`, `@bake-native/' +
            renderer +
            '-router` keeps a stack for each tab. Home passes the app name to About as a route parameter. Use Back to return home.',
        }
      : {}),
  };
}

const BINARY = /\.(jar|png|jpg|ico)$/;

function fill(text: string, values: Record<string, string>) {
  const once = (t: string) =>
    t
      .replace(/^__([A-Z_]+?)__\r?\n/gm, (m, key: string) => (values[key] === '' ? '' : m))
      .replace(/__([A-Z_]+?)__/g, (m, key: string) => values[key] ?? m);
  return once(once(text));
}

function packageJson(
  text: string,
  targets: BakeTarget[],
  template: BakeTemplate,
  values: Record<string, string>,
  meta: PackageMeta,
  dependencies: Record<string, string>,
) {
  const pkg = JSON.parse(text);
  const scripts: Record<string, string> = {
    build: targets.includes('web') ? 'bake build --target web' : 'bake build',
  };
  for (const t of TARGETS) {
    if (targets.includes(t)) scripts[t] = `bake run ${t}`;
    const script = TARGET_TEXT[t].script;
    if (targets.includes(t) && script) scripts[script[0]] = fill(script[1], values);
  }
  for (const t of TARGETS) {
    const pkgScript = TARGET_TEXT[t].packageScript;
    if (targets.includes(t) && pkgScript) scripts[pkgScript[0]] = fill(pkgScript[1], values);
  }
  if (targets.length) scripts.dev = 'bake dev';
  pkg.scripts = scripts;
  if (values.RENDERER === 'react') {
    if (targets.includes('web')) pkg.dependencies['react-dom'] = values.REACT_DOM;
    pkg.devDependencies['@types/react'] = values.REACT_TYPES;
    pkg.devDependencies.typescript = values.TYPESCRIPT;
  }
  if (values.RENDERER === 'octane') pkg.devDependencies['@tsrx/oxc'] = values.OXC;
  if (template === 'shadcn') {
    if (values.RENDERER === 'react') {
      pkg.dependencies['@base-ui/react'] = meta.shadcn.baseUi;
      pkg.dependencies['lucide-react'] = meta.shadcn.lucide;
      pkg.dependencies['react-dom'] = values.REACT_DOM;
    }
    pkg.dependencies['class-variance-authority'] = meta.shadcn.cva;
    pkg.dependencies.clsx = meta.shadcn.clsx;
    pkg.dependencies['tailwind-merge'] = meta.shadcn.tailwindMerge;
    pkg.devDependencies['@tailwindcss/postcss'] = meta.shadcn.tailwindPostcss;
    pkg.devDependencies.postcss = meta.shadcn.postcss;
    pkg.devDependencies.tailwindcss = meta.shadcn.tailwindcss;
  }
  Object.assign(pkg.dependencies, dependencies);
  return JSON.stringify(pkg, null, 2) + '\n';
}

function gitignore(text: string, skipped: string[]) {
  return text
    .split('\n')
    .filter((line) => !skipped.some((dir) => line.startsWith(`${dir}/`)))
    .join('\n');
}

export function createApp(o: CreateOptions) {
  const dest = resolve(o.dir ?? o.name);
  if (existsSync(dest) && readdirSync(dest).length > 0) throw new Error(`${dest} exists and is not empty`);
  const meta = readMeta();
  const values = templateValues(o, dest);
  const baseDir = join(templatesRoot, 'base');
  const overlayDir = join(templatesRoot, values.STARTER);
  if (!existsSync(overlayDir)) throw new Error(`Missing starter template "${values.STARTER}".`);
  const targets = TARGETS.filter((t) => o.targets.includes(t));
  const screensDir = join(packageRoot, 'dist/screens');
  const mobile = hasMobileHost(targets);
  const dependencies = starterDependencies(o.renderer, values.TEMPLATE, mobile, checkout() ? repo : undefined);
  const skipped = TARGETS.filter((t) => !targets.includes(t)).flatMap((t) => HOST_DIRS[t] ?? []);
  const written = new Set<string>();

  const copyTree = (source: string, isBase: boolean) => {
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const from = join(dir, entry);
        if (
          isBase &&
          dir === source &&
          (skipped.includes(entry) || (entry === 'tsconfig.json' && o.renderer !== 'react'))
        )
          continue;
        if (statSync(from).isDirectory()) {
          walk(from);
          continue;
        }
        // npm drops .gitignore from published packages: the template keeps it as _gitignore.
        const rel = fill(relative(source, from), values)
          .replaceAll('\\', '/')
          .replace(/(^|\/)_gitignore$/, '$1.gitignore');
        const to = join(dest, rel);
        mkdirSync(dirname(to), { recursive: true });
        if (BINARY.test(entry)) {
          copyFileSync(from, to);
        } else {
          let text = fill(readFileSync(from, 'utf8'), values);
          if (rel === 'package.json') text = packageJson(text, targets, o.template, values, meta, dependencies);
          if (rel === 'tsconfig.json') {
            const config = JSON.parse(text);
            if (targets.every((target) => target === 'web')) {
              config.compilerOptions.lib = ['ES2022', 'DOM', 'DOM.Iterable'];
              config.compilerOptions.types = ['react'];
            }
            if (o.template === 'shadcn') {
              config.compilerOptions.paths = { '@/*': ['./src/*'] };
            }
            text = JSON.stringify(config, null, 2) + '\n';
          }
          if (rel === '.gitignore') text = gitignore(text, skipped);
          // npm tarballs only preserve execute bits on package binaries.
          const executable = rel === 'android/gradlew' || rel === 'ios/build.sh' || rel === 'macos/build.sh';
          writeFileSync(to, text, { mode: executable ? 0o755 : statSync(from).mode });
        }
        written.add(rel);
      }
    };
    walk(source);
  };

  copyTree(baseDir, true);
  if (values.TEMPLATE === 'router') {
    const blank = join(templatesRoot, templateName(o.renderer, 'blank'));
    mkdirSync(join(dest, 'src'), { recursive: true });
    copyFileSync(join(blank, 'src/styles.css'), join(dest, 'src/styles.css'));
    written.add('src/styles.css');
  }
  copyTree(overlayDir, false);

  function copyIcon(source: string, file: string) {
    mkdirSync(join(dest, 'assets'), { recursive: true });
    copyFileSync(join(packageRoot, 'dist/icons', source), join(dest, 'assets', file));
    written.add('assets/' + file);
  }
  if (mobile) copyIcon('AppIcon-1024.png', 'icon.png');
  if (targets.includes('mac')) copyIcon('AppIcon.icns', 'icon.icns');
  if (targets.includes('windows')) copyIcon('favicon.ico', 'icon.ico');

  // Ship the same version catalog as the runtime so Maven consumers need no source checkout.
  if (targets.includes('android')) {
    for (const file of ['android/gradle/libs.versions.toml', 'android/gradlew.bat']) {
      copyFileSync(join(packageRoot, 'dist', file), join(dest, file));
      written.add(file);
    }
  }

  if (mobile) {
    const dir = join(dest, 'native/bake-native-screen');
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(screensDir, SCREENS_SPEC), join(dir, SCREENS_SPEC));
    written.add(`native/bake-native-screen/${SCREENS_SPEC}`);
  }
  return { dest, files: [...written].sort() };
}

/**
 * The default modules, copied with `bake add` into the new app (native/<name>, bake-modules.json).
 */
export async function addDefaultModules(dest: string, o: Pick<CreateOptions, 'targets' | 'registry'>) {
  const targets = TARGETS.filter((t) => o.targets.includes(t));
  const meta = readMeta();
  const registry = o.registry && !/^(https?|file):/.test(o.registry) ? resolve(o.registry) : o.registry;
  const { added } = await (
    ops as unknown as {
      addModules: (
        r: string[],
        c: object,
      ) => Promise<{ added: { name: string; version: string; unsupported: string[] }[] }>;
    }
  ).addModules(DEFAULT_MODULES, {
    root: dest,
    targets,
    registries: {},
    repo: checkout() ? repo : null,
    registry,
    bakeVersion: meta.core.version,
  });
  const gaps = added.filter((m) => m.unsupported.length).map((m) => `${m.name} (no ${m.unsupported.join(', ')})`);
  return [
    `  modules  ${added.map((m) => `${m.name}@${m.version}`).join(', ')}  (native/, bake-modules.json; bake module diff / bake module upgrade)`,
    ...(gaps.length
      ? [
          `  note     not every target has an implementation yet: ${gaps.join(', ')}; a build that calls one there fails`,
        ]
      : []),
  ];
}

function detectPackageManager(): 'pnpm' | 'npm' | 'yarn' | 'bun' {
  const ua = process.env.npm_config_user_agent ?? '';
  if (ua.startsWith('bun/')) return 'bun';
  if (ua.startsWith('yarn/')) return 'yarn';
  if (ua.startsWith('npm/')) return 'npm';
  return 'pnpm';
}

export async function createCommand(o: CreateOptions) {
  await runCreate(o, reporter());
}

export async function runCreate(o: CreateOptions, ui: Reporter) {
  const starter = templateName(o.renderer, o.template);
  if (ui.rich) ui.line('step', 'Scaffolding ' + starter);
  const { dest } = createApp(o);
  const where = relative(process.cwd(), dest) || '.';
  const targets = TARGETS.filter((t) => o.targets.includes(t));
  const summary = `${where}  ${o.renderer} ${canonicalTemplate(o.template)} app  (targets: ${targets.join(', ')})`;
  ui.line('success', `${where} · ${targets.join(', ')}`, '✓ ' + summary);
  const modules = await ui.task('Adding starter modules', () => addDefaultModules(dest, o));
  for (const line of modules) ui.line(line.trimStart().startsWith('note') ? 'warn' : 'step', line.trimStart(), line);
  const bakenative = bakeNativePath(o, dest);
  const hosts = targets.filter(
    (t) => HOST_DIRS[t] && !(prebuiltApple(o) && (t === 'ios' || t === 'android' || t === 'mac' || t === 'windows')),
  );
  if (hosts.length && !existsSync(join(bakenative, 'Package.swift'))) {
    const names = hosts.map((t) => TARGET_TEXT[t].name);
    ui.line(
      'warn',
      `note: the ${prose(names)} ${names.length === 1 ? 'host builds' : 'hosts build'} against the BakeNative checkout at ${bakenative}, which does not exist yet: clone it there, or create the app again with --bakenative <checkout>`,
    );
  }
  const pm = detectPackageManager();
  const runCmd = pm === 'npm' ? 'npm run' : pm;
  const commands = [`cd ${where}`, `${pm} install`];
  for (const t of targets) commands.push(`${runCmd} ${t}`);
  ui.line('info', 'Next steps\n' + commands.join('\n'), 'next:\n  ' + commands.join('\n  '));
  if (targets.some((t) => t !== 'web')) {
    ui.line('info', 'For native builds, see https://bake-native.com/docs/installation.');
  }
  ui.end('App created');
}
