// What the examples of the docs need around them, and the app that holds all examples of one framework.
import { posix } from 'node:path';
import type { Framework } from '../../docs/src/lib/framework-markdown.ts';
import { companionFiles, componentOf, type DocExample } from './doc-examples.ts';

type ByFramework = (framework: Framework) => string;

/** Registry modules that the pages install with `bake add`. */
export const MODULES = ['arrangement-view', 'camera-view', 'enriched-markdown', 'hinge', 'web-view'];

/** The `permissions` that the pages tell a reader of `modules` to put into bake.config.ts. */
export const permissionsOf = (pages: readonly { source: string }[], modules: readonly string[]): string =>
  pages
    .map(({ source }) => source.replaceAll('\r', ''))
    .filter((source) => modules.some((name) => new RegExp(`bake add [^\\n]*\\b${name}\\b`).test(source)))
    .flatMap((source) => [...source.matchAll(/^```ts title="bake\.config\.ts"\npermissions: \{\n([^]*?)^\},$/gm)])
    .map(([, entries]) => entries)
    .join('');

/** Files that a page tells the reader to add, or leaves out. `asset` is a picture or a video. */
const PAGE_FILES: Record<string, Record<string, 'asset' | ByFramework>> = {
  'guides/media.mdx': { 'cover.png': 'asset', 'media/intro.png': 'asset', 'media/intro.mp4': 'asset' },
  ...Object.fromEntries(
    ['guides/custom-transitions.mdx', 'guides/transitions.mdx'].map((page) => [
      page,
      {
        'coast.png': 'asset',
        'photos.ts': () =>
          `import src from './coast.png';\nexport const photos = [{ id: 'coast', src, remoteUrl: 'https://example.com/coast.jpg' }];\n`,
      },
    ]),
  ),
  'guides/swift-ui.mdx': {
    'AppleMenu.tsx': (framework) =>
      `import { Host, Text } from '@bake-native/${framework}/ui/swift-ui';\nexport function AppleMenu() { return <Host><Text>Menu</Text></Host>; }\n`,
  },
};

/** The props a page passes to its example, where it needs some. */
const PROPS: Record<string, string> = {
  'guides/media.mdx AlbumArt': 'avatarUrl="https://example.com/avatar.png"',
};

/**
 * Markup without imports: where its tags come from (the renderer's root by default) and the names it uses.
 * `inHost`: SwiftUI views that the page shows without the `<Host>` around them.
 */
export const AROUND: {
  page: string;
  first: string;
  from?: string;
  imports?: ByFramework;
  inHost?: true;
  names?: Record<string, string>;
}[] = [
  {
    page: 'guides/lists.mdx',
    first: '<List',
    names: { names: `['Ada']`, messages: `[{ id: '1', text: 'Hello' }]` },
  },
  { page: 'guides/native-modules.mdx', first: '<Pressable', names: { showGreeting: '() => {}' } },
  { page: 'reference/api-view.mdx', first: '<View hidden', names: { open: 'true' } },
  {
    page: 'guides/styling-and-controls.mdx',
    first: '<modal',
    names: { open: 'true', setOpen: '(_open: boolean) => {}' },
  },
  {
    page: 'guides/styling-and-controls.mdx',
    first: '<pressable',
    names: { open: 'true', setOpen: '(_open: boolean) => {}' },
  },
  {
    page: 'guides/swift-ui.mdx',
    first: '<ContextMenu>',
    from: 'ui/swift-ui',
    inHost: true,
    names: { onShare: '() => {}', onMute: '() => {}' },
  },
  {
    page: 'guides/swift-ui.mdx',
    first: '<NavigationStack',
    inHost: true,
    imports: (framework) =>
      `import { NavigationStack, ScrollView, background, environment, navigationTitle, toolbarBackground } from '@bake-native/${framework}/ui/swift-ui'; import { Pressable, Text as BakeText, View as BakeView } from '@bake-native/${framework}';`,
    names: { save: '() => {}' },
  },
  {
    page: 'modules/foldables.mdx',
    first: '<ArrangementView',
    imports: (framework) =>
      `import { ArrangementView, Primary, Secondary } from '../native/arrangement-view'; import { Text } from '@bake-native/${framework}';`,
  },
  { page: 'reference/api-modal.mdx', first: '<Overlay', names: { saved: 'true' } },
  { page: 'guides/ui.mdx', first: '<Header', from: 'ui', names: { setEnabled: '(_on: boolean) => {}' } },
  { page: 'guides/ui.mdx', first: '<TabBar', from: 'ui', names: { tab: `'home'`, setTab: '(_id: string) => {}' } },
  { page: 'modules/registry.mdx', first: '<Pressable', names: { showConnection: '() => {}' } },
  { page: 'reference/ui-header.mdx', first: '<Header', from: 'ui' },
  { page: 'reference/ui-text-input.mdx', first: '<TextInput', from: 'ui' },
  {
    page: 'reference/api-pressable.mdx',
    first: '<Pressable onPress={openMessage}>',
    names: { openMessage: '() => {}', openMenu: '() => {}' },
  },
  { page: 'reference/api-pressable.mdx', first: '<Pressable', names: { insertBold: '() => {}' } },
  { page: 'reference/api-locale.mdx', first: '<Pressable', names: { setLocale: '(_locale: string | null) => {}' } },
];

/** Examples that cannot run alone, each with the reason. */
export const NOT_RUN: { page: string; first: string; reason: string }[] = [
  { page: 'guides/brownfield.mdx', first: 'import { useEffect }', reason: 'a hook, no screen' },
  { page: 'guides/devtools.mdx', first: 'import { useState }', reason: 'needs the Rozenite controls package' },
  { page: 'guides/hydration.mdx', first: 'const [openedAt', reason: 'lines of a component body' },
  { page: 'guides/lists.mdx', first: 'const list = useRef', reason: 'lines of a component body' },
  { page: 'guides/native-modules.mdx', first: 'import { BadgeView }', reason: 'a view the reader writes' },
  {
    page: 'guides/react-native.mdx',
    first: "import { Pressable, Text, View } from 'react-native'",
    reason: 'an import to replace, which the build refuses',
  },
  { page: 'guides/react-native.mdx', first: 'const nativeDefaults', reason: 'lines to change in the example' },
  { page: 'guides/router.mdx', first: 'const appRouter', reason: 'a route list, no component' },
  { page: 'guides/screens.mdx', first: '[', reason: 'a route list, no component' },
  { page: 'guides/shadcn.mdx', first: '<Button', reason: 'needs the installed shadcn button' },
  { page: 'guides/styling-and-controls.mdx', first: 'useEffect(', reason: 'lines of a component body' },
  { page: 'guides/web-apis.mdx', first: 'useEffect(', reason: 'lines of a component body' },
  { page: 'guides/web-apis.mdx', first: 'import { watchTheme }', reason: 'lines of a component body' },
  { page: 'reference/api-locale.mdx', first: 'import { dir', reason: 'one import line' },
  { page: 'reference/api-measure-text.mdx', first: 'import { measureText }', reason: 'lines to change in the example' },
  { page: 'reference/ui-bottom-sheet.mdx', first: 'const [saved', reason: 'lines to change in the example' },
  { page: 'reference/ui-picker.mdx', first: '<Picker selectedValue', reason: 'an opening tag to change' },
  { page: 'reference/ui-picker.mdx', first: 'const [size', reason: 'lines to change in the example' },
  { page: 'reference/ui-tab-bar.mdx', first: '{', reason: 'one entry of a list' },
  { page: 'testing.mdx', first: 'import { afterEach', reason: 'a test file' },
  { page: 'reference/api-style-sheet.mdx', first: "import { Card } from 'some-package'", reason: 'needs a package' },
];

const isAt = (example: DocExample) => (entry: { page: string; first: string }) =>
  entry.page === example.page && example.first.startsWith(entry.first);

/** The pages say once, in their text, that Octane imports a registry view with `/index.tsrx`. */
const REGISTRY_VIEW = /('\.\.\/native\/[\w-]+)'/g;

const folderOf = (page: string) => page.replace('.mdx', '').replaceAll('/', '_');

/** An example as a module that exports one component, each line where the page has it. */
function moduleOf(example: DocExample, framework: Framework): { code: string; name: string } | null {
  const component = componentOf(example.code);
  const above = '\n'.repeat(example.line - 1);
  if (component) {
    const { name, how } = component;
    const add = how === 'default' ? `\nexport { ${name} };\n` : how === 'local' ? `\nexport { ${name} };\n` : '';
    return { code: above + example.code + add, name };
  }
  const [, imports, markup] = /^((?:import .*\n|\s*\n)*)(<[\s\S]*)$/.exec(example.code) ?? [];
  if (!markup) return null;
  const { from, imports: given, inHost, names = {} } = AROUND.find(isAt(example)) ?? {};
  const tags = new Set(
    [...markup.matchAll(/<([A-Z]\w*)/g)].map(([, tag]) => tag!).filter((tag) => !imports!.includes(tag)),
  );
  const before = [
    given?.(framework) ??
      (tags.size
        ? `import { ${[...tags].join(', ')} } from '@bake-native/${framework}${from ? `/${from}` : ''}';`
        : ''),
    inHost ? `import { Host } from '@bake-native/${framework}/ui/swift-ui';` : '',
    ...Object.entries(names).map(([name, value]) => `const ${name} = ${value};`),
    framework === 'react' ? 'export function Snippet() { return (<>' : 'export function Snippet() @{ <>',
    inHost ? '<Host>' : '',
  ].join(' ');
  const after = `${inHost ? '</Host>' : ''}${framework === 'react' ? '</>); }' : '</> }'}`;
  // The wrapper takes the last empty line above the markup.
  return { code: `${`${above}${imports}`.slice(0, -1)}${before}\n${markup}\n${after}\n`, name: 'Snippet' };
}

export interface DocApp {
  /** Text of each file by its path in the app; `asset` files are copied. */
  files: Record<string, string>;
  assets: string[];
  run: DocExample[];
  /** Examples that are neither run nor on the list. */
  unknown: DocExample[];
  /** Entries of `AROUND` and `NOT_RUN` that an example matches. */
  used: Set<unknown>;
}

/** One app that imports and renders every example of a framework. */
export function docApp(
  pages: { page: string; source: string; examples: DocExample[] }[],
  framework: Framework,
): DocApp {
  const extension = framework === 'react' ? 'tsx' : 'tsrx';
  const app: DocApp = { files: {}, assets: [], run: [], unknown: [], used: new Set() };
  const imports: string[] = [];
  const tags: string[] = [];
  for (const { page, source, examples } of pages) {
    const folder = folderOf(page);
    for (const example of examples) {
      const skipped = NOT_RUN.find(isAt(example));
      app.used.add(skipped).add(AROUND.find(isAt(example)));
      if (skipped) continue;
      const module = moduleOf(example, framework);
      if (!module) {
        app.unknown.push(example);
        continue;
      }
      const file = `${folder}/L${example.line}.${extension}`;
      app.files[file] = framework === 'react' ? module.code : module.code.replace(REGISTRY_VIEW, "$1/index.tsrx'");
      for (const [name, code] of Object.entries(companionFiles(example, source, framework)))
        app.files[posix.join(folder, name)] = code;
      const id = `E${app.run.push(example)}`;
      imports.push(`import { ${module.name} as ${id} } from '../${file}';`);
      tags.push(`<${id} ${PROPS[`${page} ${module.name}`] ?? ''}/>`);
    }
    if (!examples.length) continue;
    for (const [name, content] of Object.entries(PAGE_FILES[page] ?? {})) {
      const path = posix.join(folder, name);
      if (content === 'asset') app.assets.push(path);
      else app.files[path] ??= content(framework);
    }
  }
  const body = `<>\n${tags.join('\n')}\n</>`;
  app.files[`src/App.${extension}`] =
    `${imports.join('\n')}\n` +
    (framework === 'react'
      ? `export default function App() { return ${body}; }\n`
      : `export function App() @{ ${body} }\n`);
  return app;
}
