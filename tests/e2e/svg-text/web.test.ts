// #580: SVG text the build cannot see gives one console message per source in `bake dev`, and the page
// keeps drawing. On the web no BakeNative code creates the elements of a plain JS screen, so the dev
// page has to look at the document. The effects below make the elements the way plain JS does.
// What the build sees: packages/cli/test/svg-text.test.ts.
//   pnpm --filter @bake-native/e2e-tests exec vitest run svg-text/web.test.ts
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, test } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path d="M0 10H40"/>${body}</svg>`;

const source = (network: string) => `
import { useEffect } from 'react';
import { Image, Text, View } from '@bake-native/react';

const data = (body: string) => 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path d="M0 10H40"/>' + body + '</svg>');

function plainJs(id: string, tag: string) {
  const make = (name: string) => document.createElementNS('http://www.w3.org/2000/svg', name);
  const chart = make('svg');
  chart.id = id;
  const label = make(tag);
  label.append('Mon');
  chart.append(make('path'), label);
  document.getElementById('root')!.after(chart);
  return label;
}

export function App() {
  useEffect(() => {
    const label = plainJs('plain-text', 'text');
    plainJs('plain-title', 'title');
    // The same chart again: still one source.
    label.after(label.cloneNode(true));
  }, []);
  return (
    <View>
      <Image testID="data" source={data('<text>Tue</text>')} alt="Tue" />
      <Image source={data('<text>Tue</text>')} alt="Tue again" />
      <Image source={data('')} alt="no text" />
      <Image testID="network" source="${network}/wed.svg" alt="Wed" />
      <Image source="${network}/plain.svg" alt="no text" />
      <Text testID="ready">Ready</Text>
    </View>
  );
}
`;

let root: string;
let files: Server;
let dev: ChildProcess;
let browser: Browser;
let page: Page;
const said: string[] = [];

beforeAll(async () => {
  files = createServer((req, res) => {
    const body = req.url === '/wed.svg' ? svg('<text>Wed</text>') : svg('');
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' }).end(body);
  });
  await once(files.listen(0, '127.0.0.1'), 'listening');
  const address = files.address();
  assert.ok(address && typeof address === 'object');
  const outRoot = join(here, '..', '.out');
  mkdirSync(outRoot, { recursive: true });
  root = mkdtempSync(join(outRoot, 'svg-text-'));
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'svg-text-dev',
      private: true,
      type: 'module',
      dependencies: { '@bake-native/react': 'workspace:*' },
    }),
  );
  writeFileSync(join(root, 'src/App.tsx'), source(`http://127.0.0.1:${address.port}`));
  dev = spawn(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'],
    { cwd: repo, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  let url: string | undefined;
  for await (const line of createInterface({ input: dev.stdout! })) {
    if (!line.startsWith('{')) continue;
    const event = JSON.parse(line);
    if (event.event === 'serve') url = event.url;
    if (event.event === 'build') {
      assert.ok(event.ok, line);
      break;
    }
  }
  assert.ok(url);
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) said.push(message.text());
  });
  await page.goto(url);
  await page.getByTestId('ready').waitFor();
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.waitForTimeout(500);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  files?.close();
  if (dev && dev.exitCode === null) {
    dev.kill();
    await once(dev, 'exit');
  }
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}, 30_000);

const about = (what: string) => said.filter((message) => /over the SVG/.test(message) && message.includes(what));

test.each([
  ['an SVG made by plain JS', 'plain-text'],
  ['a data: URI made at run time', 'data:image/svg+xml'],
  ['a file from the network', '/wed.svg'],
])('%s with text is named once', (_, what) => {
  assert.equal(about(what).length, 1, said.join('\n'));
});

test('an SVG without text is not named', () => {
  for (const what of ['plain-title', '/plain.svg']) assert.deepEqual(about(what), []);
});

test('the rest of the page and of each SVG is still drawn', async () => {
  for (const id of ['data', 'network']) {
    const width = await page.getByTestId(id).evaluate((el) => (el as HTMLImageElement).naturalWidth);
    assert.equal(width, 40, id);
  }
  assert.equal(await page.locator('#plain-text path').count(), 1);
});
