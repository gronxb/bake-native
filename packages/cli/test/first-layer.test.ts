// The primitives' defaults are like a browser's own defaults: every rule of the app wins over them,
// on web and native, with and without cascade layers. In a stylesheet with layers they are in the
// first one (`bake-controls`), together with the control baseline.
// Runs `cargo build` when the native tools are not built yet.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { afterAll, beforeAll, onTestFinished, test } from 'vitest';
import { baselineLayer, devBaselineLayer } from '../src/build-css.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { loadBuildTools } from '../src/build-tools.ts';
import { buildWeb } from '../src/build-web.ts';
import { preflight } from '../src/build.ts';

const repo = resolve(import.meta.dirname, '../../..');
const { chromium } = createRequire(join(repo, 'tests/e2e/package.json'))('playwright');
const RENDERERS = ['react', 'octane'] as const;
type Renderer = (typeof RENDERERS)[number];

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const TAILWIND = `@import 'tailwindcss/theme.css' layer(theme);
@import 'tailwindcss/utilities.css' layer(utilities) source('./');
`;
/** One class per property, and what it computes to. */
const CLASSES = {
  'p-4': ['padding-top', '16px'],
  'bg-black': ['background-color', 'rgb(0, 0, 0)'],
  'text-3xl': ['font-size', '30px'],
  'border-4': ['border-top-width', '4px'],
} as const;
/** Each primitive, and the element the native core gives it (`css_tag_name`). */
const PRIMITIVES = {
  View: ['', '<bake-container class="CLASS"></bake-container>'],
  Text: ['', '<bake-text class="CLASS"></bake-text>'],
  Pressable: ['', '<bake-container class="bake-pressable CLASS"></bake-container>'],
  TextInput: ['', '<input class="bake-textinput CLASS">'],
  Multiline: ['multiline', '<input class="bake-textinput CLASS">'],
  Image: ['source={{ uri: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }} alt=""', '<img class="CLASS">'],
} as const;
const cases = Object.keys(PRIMITIVES).flatMap((primitive) =>
  Object.keys(CLASSES).map((name) => ({
    id: `${primitive} ${name}`,
    primitive: primitive as keyof typeof PRIMITIVES,
    name,
  })),
);

function app(renderer: Renderer, files: Record<string, string>, source: string): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-first-layer-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '@tailwindcss'), { recursive: true });
  const link = (from: string, name: string) => symlinkSync(realpathSync(from), join(modules, name), 'junction');
  for (const name of readdirSync(join(repo, 'node_modules')))
    if (!['tailwindcss', '@tailwindcss'].includes(name)) link(join(repo, 'node_modules', name), name);
  // The shadcn example installs Tailwind (the root package does not).
  for (const name of ['tailwindcss', '@tailwindcss/postcss'])
    link(join(repo, 'examples/react-shadcn-base/node_modules', name), name);
  const all = {
    'package.json': '{"name":"first-layer","private":true,"type":"module"}',
    'postcss.config.mjs': `export default { plugins: { '@tailwindcss/postcss': {} } };\n`,
    [`src/App.${renderer === 'react' ? 'tsx' : 'tsrx'}`]: source,
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

/** `body` as the app of `renderer`; `class=` becomes the renderer's own attribute. */
const component = (renderer: Renderer, body: string, before = '') =>
  `import * as Bake from '@bake-native/${renderer}';
const { ${Object.keys(PRIMITIVES)
    .filter((name) => name !== 'Multiline')
    .join(', ')} } = Bake;
${before}
export default function App() ${renderer === 'react' ? `{ return (${body.replaceAll('class=', 'className=')}); }` : `@{ ${body} }`}
`.replace(/import \* as Bake from ('[^']+');\nconst \{ (.*) \} = Bake;/, 'import { $2 } from $1;');

const everyClass = (renderer: Renderer) =>
  component(
    renderer,
    `<View>${cases
      .map(({ id, primitive, name }) => {
        const tag = primitive === 'Multiline' ? 'TextInput' : primitive;
        const text = tag === 'Text' ? 'text' : tag === 'Pressable' ? '<Text>press</Text>' : '';
        return `<${tag} ${PRIMITIVES[primitive][0]} nativeID="${id}" class="${name}"${text ? `>${text}</${tag}>` : ' />'}`;
      })
      .join('\n')}</View>`,
  );

/** Builds the app and returns the native stylesheet; the web app is in `.bake/out/web`. */
async function build(root: string, renderer: Renderer, mode = 'production'): Promise<string> {
  const before = process.env.NODE_ENV;
  onTestFinished(() => {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  });
  process.env.NODE_ENV = mode;
  let css = '';
  for (const target of ['web', 'windows']) {
    const opts = {
      command: 'build',
      root,
      renderer,
      targets: [target],
      hermesc: null,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '393x852',
      json: true,
      locales: [],
      styles: [],
      css: { webOnly: [':host'] },
      out: join(root, '.bake/out'),
    };
    const pre = await preflight(opts);
    assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
    const all = { ...opts, ...pre.opts };
    if (target === 'web') await buildWeb(all, pre.gen, pre.tools);
    else css = (await buildNativeSources(all, pre.gen, target, pre.tools)).css;
  }
  return css;
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
/** The web app in Chromium. */
async function open(root: string): Promise<any> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    const path = pathname === '/' ? '/index.html' : pathname;
    try {
      const file = readFileSync(join(root, '.bake/out/web', path));
      response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(file);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  onTestFinished(() => void server.close());
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
  return page;
}

const uaSource = readFileSync(join(repo, 'native/rust/crates/bake-css/src/user_agent.rs'), 'utf8');
const NATIVE_UA = /USER_AGENT_CSS: &str = r#"([\s\S]*?)"#/.exec(uaSource)![1];
/** The native stylesheet on the elements of the native core, with the core's own defaults below it. */
async function openNative(css: string, body: string): Promise<any> {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  const native = css
    .replace(/not\s*\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: no-such-value)')
    .replace(/\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: block)');
  await page.setContent(`<style>@layer native-ua { ${NATIVE_UA} }</style><style>${native}</style>${body}`);
  return page;
}

const read = (page: any, wanted: Record<string, string[]>): Promise<Record<string, string>> =>
  page.evaluate(async (wanted: Record<string, string[]>) => {
    const find = (id: string) => document.getElementById(id);
    for (let i = 0; i < 200 && !Object.keys(wanted).every(find); i++) await new Promise((r) => setTimeout(r, 20));
    return Object.fromEntries(
      Object.entries(wanted).map(([id, names]) => {
        const style = getComputedStyle(find(id)!);
        return [id, names.map((name) => style.getPropertyValue(name)).join(' ')];
      }),
    );
  }, wanted);

for (const renderer of RENDERERS) {
  test(`${renderer}: a layered class wins over the default of each primitive`, { timeout: 120_000 }, async () => {
    const root = app(renderer, { 'src/styles.css': TAILWIND }, everyClass(renderer));
    const native = await build(root, renderer);
    const wanted = Object.fromEntries(cases.map(({ id, name }) => [id, [CLASSES[name as keyof typeof CLASSES][0]]]));
    const expected = Object.fromEntries(cases.map(({ id, name }) => [id, CLASSES[name as keyof typeof CLASSES][1]]));
    const body = cases
      .map(({ id, primitive, name }) =>
        PRIMITIVES[primitive][1].replace('CLASS', name).replace(/^<\S+/, (tag) => `${tag} id="${id}"`),
      )
      .join('');
    const found = {
      web: await read(await open(root), wanted),
      native: await read(await openNative(native, body), wanted),
    };
    assert.deepEqual(found, { web: expected, native: expected });
  });

  for (const [where, open_, close] of [
    ['in a layer', '@layer base {', '}'],
    ['without a layer', '', ''],
  ])
    test(
      `${renderer}: a universal rule of the app ${where} sets a View alike on web and native`,
      { timeout: 120_000 },
      async () => {
        const css = `${open_} * { display: block; flex-direction: row-reverse; box-sizing: content-box; } ${close}\n`;
        const root = app(renderer, { 'src/styles.css': css }, component(renderer, `<View nativeID="view" />`));
        const native = await build(root, renderer);
        const wanted = { view: ['display', 'flex-direction', 'box-sizing'] };
        const expected = { view: 'block row-reverse content-box' };
        assert.deepEqual(
          {
            web: await read(await open(root), wanted),
            native: await read(await openNative(native, '<bake-container id="view"></bake-container>'), wanted),
          },
          { web: expected, native: expected },
        );
      },
    );

  test(
    `${renderer}: a stylesheet with layers that loads later leaves the defaults in the first layer`,
    { timeout: 120_000 },
    async () => {
      const root = app(
        renderer,
        { 'src/styles.css': '.plain { color: red; }\n', 'src/late.css': '@layer late { .late { padding: 16px; } }\n' },
        component(
          renderer,
          `<Pressable nativeID="late" class="late" onPress={load}><Text>press</Text></Pressable>`,
          `const load = () => void import('./late.css').then(() => { (globalThis as any).lateLoaded = true; });`,
        ),
      );
      await build(root, renderer);
      const page = await open(root);
      assert.deepEqual(await read(page, { late: ['padding-top'] }), { late: '0px' });
      await page.click('#late');
      await page.waitForFunction(() => (globalThis as any).lateLoaded === true);
      assert.deepEqual(await read(page, { late: ['padding-top'] }), { late: '16px' });
    },
  );

  test(
    `${renderer}: a rule without a layer wins, and an app without layers gets none`,
    { timeout: 120_000 },
    async () => {
      const root = app(
        renderer,
        { 'src/styles.css': '.own { padding: 16px; border: 4px solid; font-size: 30px; }\n' },
        component(
          renderer,
          `<View><Pressable nativeID="press" class="own" /><Text nativeID="text" class="own">text</Text></View>`,
        ),
      );
      const native = await build(root, renderer);
      const wanted = Object.fromEntries(
        ['press', 'text'].map((id) => [id, ['padding-top', 'border-top-width', 'font-size']]),
      );
      const expected = { press: '16px 4px 30px', text: '16px 4px 30px' };
      const body =
        '<bake-container id="press" class="bake-pressable own"></bake-container><bake-text id="text" class="own"></bake-text>';
      assert.deepEqual(
        { web: await read(await open(root), wanted), native: await read(await openNative(native, body), wanted) },
        { web: expected, native: expected },
      );
      assert.doesNotMatch(native, /@layer/);
    },
  );
}

// A border needs a style (CSS Backgrounds 3 §3.3), on every primitive and in every state of a field.
// The base styles of an app may give one to every element, as Tailwind's do.
const BORDERS = {
  width: ['0px none', '4px solid'],
  style: ['3px solid', '0px solid'],
  both: ['4px solid', '4px solid'],
  border: ['1px solid', '1px solid'],
  'border-b-2': ['0px none', '0px solid'],
} as const;
const BASE = '* { border: 0 solid; }';
const OWN = '.width { border-width: 4px; } .style { border-style: solid; } .both { border: 4px solid; }\n';
/** The stylesheet, and whether its base rule gives every element a style. */
const SHEETS = {
  'without base styles': [TAILWIND + OWN, 0],
  'with base styles in a layer': [
    `@layer theme, base, utilities;\n${TAILWIND}@layer base { ${BASE} }\n@layer utilities { ${OWN} }\n`,
    1,
  ],
  // As Tailwind 3 writes them. A layered class loses to them, so only the app's own classes count.
  'with base styles without a layer': [`${BASE}\n${OWN}`, 1],
} as const;
const FIELDS = { on: '', off: 'editable={false}' };

for (const renderer of RENDERERS)
  for (const [where, [sheet, i]] of Object.entries(SHEETS))
    test(`${renderer}: a border needs a style on each primitive, ${where}`, { timeout: 120_000 }, async () => {
      const tailwind = sheet.includes('tailwindcss');
      const names = Object.keys(BORDERS).filter((name) => tailwind || OWN.includes(`.${name} `));
      const boxes = Object.keys(PRIMITIVES).flatMap((primitive) =>
        names.flatMap((name) =>
          Object.entries(primitive === 'TextInput' || primitive === 'Multiline' ? FIELDS : { on: '' }).map(
            ([state, prop]) => ({ id: `${primitive} ${name} ${state}`, primitive, name, state, prop }),
          ),
        ),
      );
      const [attributes, elements] = [0, 1].map((at) =>
        Object.fromEntries(Object.entries(PRIMITIVES).map(([name, both]) => [name, both[at]!])),
      );
      const jsx = boxes.map(({ id, primitive, name, prop }) => {
        const tag = primitive === 'Multiline' ? 'TextInput' : primitive;
        const text = tag === 'Text' ? 'text' : tag === 'Pressable' ? '<Text>press</Text>' : '';
        const open = `<${tag} ${attributes![primitive]} ${prop} nativeID="${id}" class="${name}"`;
        return text ? `${open}>${text}</${tag}>` : `${open} />`;
      });
      const rows = '<View class="divide-y"><View nativeID="row 1" /><View nativeID="row 2" /></View>';
      const root = app(
        renderer,
        { 'src/styles.css': sheet },
        // The app's stylesheet before the renderer: the defaults still come first.
        `import './styles.css';\n${component(renderer, `<View>${jsx.join('\n')}${rows}</View>`)}`,
      );
      const native = await build(root, renderer);
      const body =
        boxes
          .map(({ id, primitive, name, state }) =>
            elements!
              [primitive]!.replace('CLASS', name)
              .replace(/^<\S+/, (tag) => `${tag} id="${id}"${state === 'off' ? ' disabled' : ''}`),
          )
          .join('') +
        '<bake-container class="divide-y"><bake-container id="row 1"></bake-container><bake-container id="row 2"></bake-container></bake-container>';
      const top = ['border-top-width', 'border-top-style'];
      const bottom = ['border-bottom-width', 'border-bottom-style'];
      const wanted = {
        ...Object.fromEntries(boxes.map(({ id }) => [id, top])),
        ...Object.fromEntries(['row 1', 'row 2'].map((id) => [id, bottom])),
      };
      const expected = {
        ...Object.fromEntries(boxes.map(({ id, name }) => [id, BORDERS[name as keyof typeof BORDERS][i]])),
        'row 1': tailwind ? '1px solid' : '0px solid',
        'row 2': i ? '0px solid' : '0px none',
      };
      const pages = { web: await open(root), native: await openNative(native, body) };
      for (const [target, page] of Object.entries(pages)) {
        assert.deepEqual({ [target]: await read(page, wanted) }, { [target]: expected });
        for (const primitive of ['TextInput', 'Multiline'])
          for (const name of names) {
            const id = `${primitive} ${name} on`;
            await page.locator(`[id="${id}"]`).focus();
            assert.deepEqual(await read(page, { [id]: top }), { [id]: expected[id] }, `${target}, focused`);
          }
        for (const primitive of tailwind ? Object.keys(PRIMITIVES) : []) {
          const id = `${primitive} border-b-2 on`;
          assert.deepEqual(await read(page, { [id]: bottom }), { [id]: '2px solid' }, target);
        }
      }
    });

// ---------------------------------------------------------------- the order of the stylesheets

const DEFAULTS = ['packages/core/src/controls.css', 'packages/react/src/primitives.css'].map((file) =>
  join(repo, file),
);
const LATER = {
  'Tailwind before the defaults':
    '@layer theme, base, components, utilities;\n@layer utilities { .app { padding: 16px; } }\n',
  "the app's own list of layers": '@charset "utf-8";\n@layer mine, yours;\n@layer mine { .app { padding: 16px; } }\n',
};
const padding = async (sheets: string[]) => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.setContent(
    `${sheets.map((css) => `<style>${css}</style>`).join('')}<div id="app" class="bake-pressable app"></div>`,
  );
  return (await read(page, { app: ['padding-top'] })).app;
};
/** What a plugin makes of a stylesheet. */
const transformed = (plugin: any, file: string, css: string): string => plugin.transform?.(css, file)?.code ?? css;

for (const [order, css] of Object.entries(LATER)) {
  test(`build: the defaults are the first layer with ${order} first`, async () => {
    const { postcss, adapterStyles = [] } = await loadBuildTools(repo, 'react');
    const plugins: any[] = baselineLayer(postcss, adapterStyles);
    const defaults = DEFAULTS.map((file) => transformed(plugins[0], file, readFileSync(file, 'utf8')));
    // In one file, and in two that the page loads in this order.
    for (const files of [[[css, ...defaults].join('\n')], [css, defaults.join('\n')]]) {
      const bundle = Object.fromEntries(
        files.map((source, i) => [`${i}.css`, { type: 'asset', fileName: `${i}.css`, source }]),
      );
      plugins[1].generateBundle({}, bundle);
      assert.equal(await padding(Object.values(bundle).map((file) => file.source)), '16px');
    }
  });

  test(`dev: the defaults are the first layer with ${order} first`, async () => {
    const { postcss, adapterStyles = [] } = await loadBuildTools(repo, 'react');
    const dev = devBaselineLayer(postcss, adapterStyles);
    const sheets = [css, ...DEFAULTS.map((file) => readFileSync(file, 'utf8'))];
    const files = [join(repo, 'src/app.css'), ...DEFAULTS];
    assert.equal(await padding(files.map((file, i) => transformed(dev.plugin, file, sheets[i]))), '16px');
    assert.deepEqual(dev.stale(), []);
  });

  test(`dev: the defaults are served again when a stylesheet with ${order} loads later`, async () => {
    const { postcss, adapterStyles = [] } = await loadBuildTools(repo, 'react');
    const dev = devBaselineLayer(postcss, adapterStyles);
    const serve = (file: string) => transformed(dev.plugin, file, readFileSync(file, 'utf8'));
    let defaults = DEFAULTS.map(serve);
    assert.doesNotMatch(defaults.join(''), /@layer/);
    const later = transformed(dev.plugin, join(repo, 'src/late.css'), css);
    assert.deepEqual(dev.stale(), DEFAULTS);
    defaults = DEFAULTS.map(serve);
    assert.deepEqual(dev.stale(), []);
    assert.equal(await padding([...defaults, later]), '16px');
    // The page stops loading it: the defaults come out of the layer.
    dev.keep(new Set(DEFAULTS));
    assert.deepEqual(dev.stale(), DEFAULTS);
  });
}
