// A text field in a new app must have the same colors on web and native, in the light and the dark theme.
// shadcn's `Input` sets a transparent background and no text color: the starter's stylesheet gives it the
// theme's. Both stylesheets of a build are measured in Chromium on the elements of the web app. A field
// has the same default colors there as in the native core (`fieldtext` on `field`).
import assert from 'node:assert/strict';
import {
  copyFileSync,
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
import { extname, join, resolve } from 'node:path';
import { afterAll, beforeAll, onTestFinished, test } from 'vitest';
import { configBuildFields } from '../../cli/cli/config/cli-args.ts';
import { loadBakeConfig } from '../../cli/cli/config/loader.ts';
import { buildNativeSources } from '../../cli/src/build-sources.ts';
import { buildWeb } from '../../cli/src/build-web.ts';
import { preflight } from '../../cli/src/build.ts';
import { createApp } from '../src/create.ts';
import { RENDERERS, TEMPLATES, type BakeRenderer } from '../src/templates.ts';

const repo = resolve(import.meta.dirname, '../../..');
const { chromium } = createRequire(join(repo, 'tests/e2e/package.json'))('playwright');

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

/** The colors of shadcn's `Input` (`npx shadcn add input`); it names no text color. */
const INPUT =
  'border border-input bg-transparent placeholder:text-muted-foreground disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30 dark:disabled:bg-input/80';

/** What a field is given, and whether its text must have the color of the text around it. */
const FIELDS: Record<string, { classes: string; props?: string; inherits: boolean }> = {
  shadcn: { classes: INPUT, inherits: true },
  disabled: { classes: INPUT, props: 'editable={false}', inherits: true },
  plain: { classes: '', inherits: true },
  'own text': { classes: `${INPUT} text-red-500`, inherits: false },
  'own background': { classes: 'bg-muted', inherits: true },
};

function appSource(renderer: BakeRenderer): string {
  const attribute = renderer === 'react' ? 'className' : 'class';
  const field = (theme: string, name: string, lines: string) =>
    `<TextInput ${lines} ${FIELDS[name].props ?? ''} nativeID="${theme}/${name}/${lines || 'one line'}" ${attribute}="${FIELDS[name].classes}" defaultValue="typed" placeholder="hint" />`;
  const themes = ['light', 'dark'].map(
    (theme) =>
      `<View nativeID="${theme}" ${attribute}="${theme} bg-background text-foreground">
${Object.keys(FIELDS)
  .flatMap((name) => ['', 'multiline'].map((lines) => field(theme, name, lines)))
  .join('\n')}
</View>`,
  );
  const body = `<View>\n${themes.join('\n')}\n</View>`;
  return `import { TextInput, View } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;
}

/** Links what the repository installs for the app: its own packages and Tailwind. */
function install(app: string): void {
  const modules = join(app, 'node_modules');
  mkdirSync(join(modules, '@tailwindcss'), { recursive: true });
  const link = (from: string, name: string) => symlinkSync(realpathSync(from), join(modules, name), 'junction');
  for (const name of readdirSync(join(repo, 'node_modules')))
    if (!['tailwindcss', '@tailwindcss'].includes(name)) link(join(repo, 'node_modules', name), name);
  const example = join(repo, 'examples/react-shadcn-base/node_modules');
  for (const name of ['tailwindcss', '@tailwindcss/postcss']) link(join(example, name), name);
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
async function serve(dir: string): Promise<string> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    const path = pathname === '/' ? '/index.html' : pathname;
    try {
      const file = readFileSync(join(dir, path));
      response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
      response.end(file);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  onTestFinished(() => void server.close());
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
}

/** Chromium reads the native stylesheet as a native target does. */
const asNative = (css: string) =>
  css
    .replace(/not\s*\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: no-such-value)')
    .replace(/\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: block)');

type Colors = Record<'color' | 'background' | 'placeholder' | 'caret' | 'around', string>;
const measure = (page: any): Promise<Record<string, Colors>> =>
  page.evaluate(() => {
    // The two stylesheets write one color in different color spaces: compare what is painted.
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
    const painted = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return canvas.getImageData(0, 0, 1, 1).data.join(' ');
    };
    const out: Record<string, any> = {};
    for (const field of document.querySelectorAll<HTMLElement>('input, textarea')) {
      const style = getComputedStyle(field);
      out[field.id] = {
        color: painted(style.color),
        background: painted(style.backgroundColor),
        placeholder: painted(getComputedStyle(field, '::placeholder').color),
        caret: painted(style.caretColor),
        around: painted(getComputedStyle(field.parentElement!).color),
      };
    }
    return out;
  });

/** The colors of every field in a new app; `example` gives it the stylesheet and settings of an example. */
async function colors(renderer: BakeRenderer, template: (typeof TEMPLATES)[number], example?: string) {
  const root = mkdtempSync(join(tmpdir(), 'bake-starter-fields-'));
  const mode = process.env.NODE_ENV;
  onTestFinished(() => {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  // Tailwind optimizes the stylesheet of a production build.
  process.env.NODE_ENV = 'production';
  createApp({ dir: root, name: 'sample', renderer, template, targets: ['web', 'windows'] });
  install(root);
  if (example) {
    copyFileSync(join(repo, example, 'bake.config.ts'), join(root, 'bake.config.ts'));
    copyFileSync(join(repo, example, 'src/index.css'), join(root, 'src/styles.css'));
  }
  rmSync(join(root, 'src/dashboard'), { recursive: true, force: true });
  writeFileSync(join(root, `src/App.${renderer === 'react' ? 'tsx' : 'tsrx'}`), appSource(renderer));

  const config = await loadBakeConfig(root);
  const build = async (target: 'web' | 'windows') => {
    const opts = {
      ...configBuildFields(config),
      command: 'build',
      root,
      targets: [target],
      hermesc: null,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '393x852',
      json: true,
      locales: [],
      styles: [],
      out: join(root, '.bake/out'),
    };
    const pre = await preflight(opts);
    assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
    const all = { ...opts, ...pre.opts };
    if (target === 'web') await buildWeb(all, pre.gen, pre.tools);
    else return (await buildNativeSources(all, pre.gen, target, pre.tools)).css as string;
  };
  await build('web');
  const native = asNative((await build('windows'))!);

  const found: Record<string, { web: Colors; native: Colors }> = {};
  const url = await serve(join(root, '.bake/out/web'));
  for (const system of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme: system });
    await page.goto(url);
    await page.waitForSelector('textarea', { state: 'attached' });
    const web = await measure(page);
    await page.evaluate((css: string) => {
      for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) sheet.remove();
      document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
    }, native);
    const same = await measure(page);
    await page.close();
    for (const id in web) found[`${system} system, ${id}`] = { web: web[id], native: same[id] };
  }
  return found;
}

/** Web and native agree, and with a theme the text has the color around it unless a class names one. */
function check(found: Record<string, { web: Colors; native: Colors }>, themed: boolean): void {
  assert.equal(Object.keys(found).length, 2 * 2 * 2 * Object.keys(FIELDS).length);
  const pick = (side: 'web' | 'native') =>
    Object.fromEntries(
      Object.entries(found).map(([id, both]) => {
        const { color, background, caret, placeholder } = both[side];
        // Tailwind's base, which only the web loads, sets the placeholder of a field without classes.
        const named = FIELDS[id.split('/')[1]].classes.includes('placeholder:');
        return [id, { color, background, caret, ...(named && { placeholder }) }];
      }),
    );
  assert.deepEqual(pick('native'), pick('web'));
  if (!themed) return;
  for (const [id, both] of Object.entries(found))
    for (const side of ['web', 'native'] as const) {
      const { color, caret, around } = both[side];
      const { inherits } = FIELDS[id.split('/')[1]];
      assert.equal(color === around, inherits, `${side} ${id}: ${color} in ${around}`);
      assert.equal(caret, color, `${side} ${id}: caret`);
    }
  const background = (name: string) => found[`light system, dark/${name}/one line`].native.background;
  assert.equal(background('plain'), '0 0 0 0');
  assert.notEqual(background('own background'), '0 0 0 0');
}

for (const renderer of RENDERERS)
  for (const template of TEMPLATES)
    test(
      `${renderer}-${template}: a text field has the same colors on web and native`,
      { timeout: 120_000 },
      async () => {
        // A starter without a theme leaves a field the browser's own colors.
        check(await colors(renderer, template), template === 'shadcn');
      },
    );

test(
  'examples/react-shadcn-base: a text field has the same colors on web and native',
  { timeout: 120_000 },
  async () => {
    check(await colors('react', 'shadcn', 'examples/react-shadcn-base'), true);
  },
);
