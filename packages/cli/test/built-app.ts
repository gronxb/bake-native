// An app built as `bake build` does it, opened in Chromium: the web app, and the native stylesheet on
// the elements of the native core. For the tests of which rule wins (first-layer, ui-first-layer).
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
import { afterAll, beforeAll, onTestFinished } from 'vitest';
import { buildNativeSources } from '../src/build-sources.ts';
import { buildWeb } from '../src/build-web.ts';
import { preflight } from '../src/build.ts';

export const repo = resolve(import.meta.dirname, '../../..');
const { chromium } = createRequire(join(repo, 'tests/e2e/package.json'))('playwright');
export const RENDERERS = ['react', 'octane'] as const;
export type Renderer = (typeof RENDERERS)[number];

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});
export const newPage = async (): Promise<any> => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  return page;
};

export const TAILWIND = `@import 'tailwindcss/theme.css' layer(theme);
@import 'tailwindcss/utilities.css' layer(utilities) source('./');
`;

export function app(renderer: Renderer, files: Record<string, string>, source: string): string {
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

/** A failed build names each finding: Vitest prints the list of the error as `[Object]` only. */
function named(error: Error & { errors?: { message: string; loc: { file: string; line: number } }[] }): never {
  const findings = (error.errors ?? []).map(({ message, loc }) => `${loc.file}:${loc.line} ${message}`);
  throw new Error([error.message, ...findings].join('\n'), { cause: error });
}

/** Builds the app and returns the native stylesheet; the web app is in `.bake/out/web`. */
export async function build(
  root: string,
  renderer: Renderer,
  mode = 'production',
  targets = ['web', 'windows'],
): Promise<string> {
  const before = process.env.NODE_ENV;
  onTestFinished(() => {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  });
  process.env.NODE_ENV = mode;
  let css = '';
  for (const target of targets) {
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
    else css = (await buildNativeSources(all, pre.gen, target, pre.tools).catch(named)).css;
  }
  return css;
}

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
/** The web app in Chromium. */
export async function open(root: string): Promise<any> {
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
  const page = await newPage();
  await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
  return page;
}

const uaSource = readFileSync(join(repo, 'native/rust/crates/bake-css/src/user_agent.rs'), 'utf8');
const NATIVE_UA = /USER_AGENT_CSS: &str = r#"([\s\S]*?)"#/.exec(uaSource)![1];
/** The native stylesheet on the elements of the native core, with the core's own defaults below it. */
export async function openNative(css: string, body: string): Promise<any> {
  const page = await newPage();
  const native = css
    .replace(/not\s*\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: no-such-value)')
    .replace(/\(\s*-bake-native\s*:\s*true\s*\)/g, '(display: block)');
  await page.setContent(`<style>@layer native-ua { ${NATIVE_UA} }</style><style>${native}</style>${body}`);
  return page;
}

export const read = (page: any, wanted: Record<string, string[]>): Promise<Record<string, string>> =>
  page.evaluate(async (wanted: Record<string, string[]>) => {
    const find = (id: string) => document.querySelector(`[id="${id}"], [data-testid="${id}"]`);
    for (let i = 0; i < 200 && !Object.keys(wanted).every(find); i++) await new Promise((r) => setTimeout(r, 20));
    return Object.fromEntries(
      Object.entries(wanted).map(([id, names]) => {
        const style = getComputedStyle(find(id)!);
        return [id, names.map((name) => style.getPropertyValue(name)).join(' ')];
      }),
    );
  }, wanted);
