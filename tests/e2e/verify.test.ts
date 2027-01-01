import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { captureVerification } from '../../packages/cli/internal/verify-capture.ts';
import { connect } from '../../packages/cli/cli/client.ts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const verifier = join(repo, 'tools/verify-app.ts');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bake-verify-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Five runs of the verifier: 86 s on a Windows PC on 2026-12-26, so the machine decides the time.
test('the repository verifier runs app E2E and reports first-screen regressions', { timeout: 240_000 }, (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules/@e2e-dev'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@bake-native'));
  for (const name of ['vite', 'octane', '@bake-native/octane'])
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  for (const name of ['e2e', '@e2e-dev/web', 'playwright', '@bake-native/testing'])
    symlinkSync(join(repo, 'tests/e2e/node_modules', name), join(root, 'node_modules', name), 'junction');
  writeFileSync(join(root, 'package.json'), '{"name":"verify-fixture","type":"module"}\n');
  writeFileSync(
    join(root, 'src/App.tsrx'),
    `import { Pressable, Text, View } from '@bake-native/octane';
  export default function App() @{
    <View>
      <Pressable class="unnamed" />
      <Text class="faint">Low contrast text</Text>
      <Text class="clipped">The quick brown fox</Text>
    </View>
  }`,
  );
  writeFileSync(
    join(root, 'src/styles.css'),
    `
    body { background: white; }
    .unnamed { width: 44px; height: 44px; }
    .faint { color: #aaa; }
    @media (prefers-color-scheme: dark) { body { background: #111; } }
    .clipped { width: 175px; overflow: hidden; white-space: nowrap; font-size: 1rem; }
  `,
  );
  const config = join(root, 'e2e.config.mjs');
  writeFileSync(
    config,
    `
    import { join } from 'node:path';
    import { web } from '@e2e-dev/web';
    import { webTarget } from '@bake-native/testing/targets';
    export default {
      tests: ['smoke.e2e.ts'],
      targets: [webTarget(web, { browser: 'chromium', root: join(process.env.BAKE_VERIFY_BUNDLES, 'web') })],
      workers: 1,
      retries: 0,
    };
  `,
  );
  writeFileSync(
    join(root, 'smoke.e2e.ts'),
    `
    import { expect, test } from 'e2e';
    test('shows the first screen', async ({ app, screen }) => {
      await app.open('/');
      await expect(screen.getByText('Low contrast text')).toBeVisible();
    });
  `,
  );
  const run = (...flags) => {
    const result = spawnSync(process.execPath, [verifier, '--root', root, '--json', ...flags], {
      encoding: 'utf8',
      timeout: 55_000,
    });
    assert.ifError(result.error);
    assert.doesNotThrow(() => JSON.parse(result.stdout), result.stderr);
    return { code: result.status, report: JSON.parse(result.stdout) };
  };

  const normal = run();
  assert.equal(normal.code, 0, JSON.stringify(normal.report));
  assert.equal(normal.report.status, 'findings');
  assert.equal(normal.report.stages.find((stage) => stage.name === 'e2e').status, 'passed');
  assert.equal(normal.report.captures.length, 9);
  for (const capture of normal.report.captures) {
    const { width, height } = PNG.sync.read(readFileSync(capture.png));
    assert.deepEqual([width, height], [capture.width, capture.height], capture.cell);
    assert.ok(existsSync(capture.evidence), capture.cell);
  }
  for (const check of ['a11y.name', 'a11y.contrast', 'text.overflow'])
    assert.ok(
      normal.report.findings.some((finding) => finding.check === check),
      JSON.stringify(normal.report.findings),
    );
  const corner = (cell) => {
    const capture = normal.report.captures.find((capture) => capture.cell === cell);
    return [...PNG.sync.read(readFileSync(capture.png)).data.subarray(0, 3)];
  };
  assert.deepEqual(corner('web-phone-light'), [255, 255, 255]);
  assert.deepEqual(corner('web-phone-dark'), [17, 17, 17]);
  assert.equal(run('--strict').code, 1);

  writeFileSync(
    join(root, 'smoke.e2e.ts'),
    `
    import { test } from 'e2e';
    test('a failing app test', async () => { throw new Error('regression'); });
  `,
  );
  const failed = run();
  assert.equal(failed.code, 0, JSON.stringify(failed.report));
  assert.equal(failed.report.stages.find((stage) => stage.name === 'e2e').status, 'findings');

  const missing = run('--e2e-config', 'missing.config.mjs');
  assert.equal(missing.code, 2);
  assert.match(missing.report.stages.find((stage) => stage.name === 'e2e').detail, /E2E config missing/);

  writeFileSync(
    join(root, 'src/App.tsrx'),
    'import { View } from "@bake-native/octane"; import "./missing.js"; export default function App() @{ <View /> }',
  );
  const broken = run();
  assert.equal(broken.code, 2);
  assert.match(broken.report.stages.find((stage) => stage.name === 'build').detail, /missing\.js/);
  assert.equal(broken.report.captures.length, 0);
});

/** `bake verify` for a native target against a simulated debug host on the real inspect transport. */
async function verifyNative(
  t,
  {
    target = 'mac',
    html,
    x = () => 2,
    nodes,
  }: { target?: 'mac' | 'ios'; html: string; x?: (scheme: string) => number; nodes: (x: number, fontScale: number) => unknown[] },
) {
  const sizes = target === 'mac' ? ['desktop'] : ['phone', 'tablet'];
  const root = fixture(t);
  const bundle = join(root, 'bundles');
  const artifacts = join(root, 'artifacts');
  mkdirSync(join(bundle, 'web'), { recursive: true });
  mkdirSync(artifacts);
  writeFileSync(join(bundle, 'web/index.html'), `<div id="root">${html}</div>`);
  let scheme, fontScale;
  const server = createServer((socket) => {
    let request = '';
    socket.setEncoding('utf8');
    socket.on('data', (data) => {
      request += data;
      if (!request.endsWith('\n')) return;
      const query = JSON.parse(request);
      assert.equal(query.token, 'fixture');
      const left = x(scheme);
      let reply;
      switch (query.query) {
        case 'prefer':
          ({ scheme, font_scale: fontScale } = query);
          reply = {};
          break;
        case 'capture': {
          const png = new PNG({ width: 64, height: 64 });
          png.data.fill(255);
          for (let y = 4; y < 20; y++)
            for (let column = left; column < left + 12; column++) {
              const offset = (y * 64 + column) * 4;
              png.data.fill(0, offset, offset + 3);
            }
          writeFileSync(query.path, PNG.sync.write(png));
          reply = { width: 64, height: 64, scale: 1 };
          break;
        }
        case 'layout_dump':
          reply = { nodes: nodes(left, fontScale) };
          break;
        case 'layout':
          reply = { canvasBackground: '#ffffffff' };
          break;
        case 'a11y':
          reply = { root: { role: 'document' } };
          break;
        case 'errors':
          reply = { count: 0, js_stopped: false, errors: [] };
          break;
        default:
          assert.fail(query.query);
      }
      socket.end(JSON.stringify({ status: 0, reply }) + '\n');
    });
  });
  await new Promise((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
  onTestFinished(() => new Promise((done) => server.close(done)));
  writeFileSync(
    join(root, `${process.pid}.json`),
    JSON.stringify({
      port: server.address().port,
      pid: process.pid,
      platform: target === 'mac' ? 'macos' : 'ios-sim',
      token: 'fixture',
    }),
  );
  writeFileSync(
    join(root, 'bake.verify.ts'),
    `
    import { writeFileSync } from 'node:fs';
    export default ({ target, size }) => {
      if (target !== '${target}' || !${JSON.stringify(sizes)}.includes(size)) throw new Error('unexpected native target or size');
      return {
        pid: ${process.pid}, env: { BAKE_INSPECT_DIR: ${JSON.stringify(root)} },
        close: () => writeFileSync(${JSON.stringify(join(root, 'closed'))}, '')
      };
    };
  `,
  );
  const captures = [];
  const findings = [];
  await captureVerification({
    root,
    artifacts,
    bundle,
    targets: [target],
    connect,
    captures,
    findings,
    require: createRequire(import.meta.url),
    stage: async (_name, work) => {
      await work();
      return true;
    },
  });
  assert.ok(existsSync(join(root, 'closed')));
  assert.equal(captures.length, 6 * sizes.length);
  return {
    findings,
    evidence: (cell) => JSON.parse(readFileSync(join(artifacts, `${cell}.json`), 'utf8')),
  };
}

const webBox =
  '<div style="position: absolute; left: 2px; top: 4px; width: 12px; height: 16px; background: black;"></div>';
const nativeBox = (x) => ({ path: '0', tag: 'div', rect: [x, 4, 12, 16], background: '#000000ff' });

test('verify captures through native inspect and finds a box shift against Chromium', async (t) => {
  // Dark alone contains the 4px drift.
  const { findings, evidence } = await verifyNative(t, {
    html: webBox,
    x: (scheme) => (scheme === 'dark' ? 6 : 2),
    nodes: (x) => [nativeBox(x)],
  });
  assert.deepEqual(
    findings.map(({ check, cell }) => [check, cell]),
    [
      ['parity.rect', 'mac-desktop-dark'],
      ['parity.pixel', 'mac-desktop-dark'],
    ],
  );
  const { parity } = evidence('mac-desktop-dark');
  assert.equal(parity.rects.failed[0].delta, 4);
  assert.ok(parity.pixels.diffPixels > 0);
  assert.ok(existsSync(parity.diff));
});

test('verify gives the same result for a native view with and without elements of the app in it', async (t) => {
  const verify = async (role: string, inside: (fontScale: number) => unknown[]) => {
    const { findings, evidence } = await verifyNative(t, {
      html: `${webBox}<div style="position: absolute; left: 20px; top: 30px; width: 30px; height: 20px"></div>`,
      nodes: (x, fontScale) => [
        nativeBox(x),
        { path: '1', tag: 'bake-custom', role, rect: [20, 30, 30, 20], text: '', background: '#ffffffff' },
        ...inside(fontScale),
      ],
    });
    const cells = ['light', 'dark', 'large-text'].map((name) => {
      const { nodes, parity } = evidence(`mac-desktop-${name}`);
      return { nodes, rects: parity.rects, pixels: parity.pixels };
    });
    return { findings, cells };
  };
  // Each audit has something to find in it: faint text, a text that 2× makes too tall for its box, a wrong box.
  const text = { tag: 'bake-text', role: 'text', text: 'Pane', color: '#eeeeeeff', background: '#00000000' };
  const elements = (fontScale: number) => [
    { path: '1/0', tag: 'bake-container', role: 'box', rect: [20, 30, 30, 20], text: '', background: '#ffffffff' },
    { path: '1/0/0', ...text, rect: [20, 30, 25, 20], fontSize: 14 * fontScale, fontWeight: 400, lineHeight: 'normal' },
  ];
  const leaf = await verify('nativeView', () => []);
  assert.deepEqual(leaf.findings, []);
  assert.deepEqual(await verify('nativeView', elements), leaf);
  // The same elements in a box of the app are found by all three checks.
  const checks = (await verify('box', elements)).findings.map(({ check }) => check);
  for (const check of ['a11y.contrast', 'text.overflow', 'parity.rect']) assert.ok(checks.includes(check), check);
});

// The box is at 2px for a mouse and at 6px for touch. A host that draws it at the other place differs in every cell.
test.each([
  ['ios', 6, ['phone', 'tablet']],
  ['mac', 2, ['desktop']],
] as const)('verify compares %s with Chromium for its main pointer', async (target, left, sizes) => {
  const verify = (x: number) =>
    verifyNative(undefined, {
      target,
      html: `<style>@media (pointer: coarse) and (hover: none) { #root > div { left: 6px !important } }</style>${webBox}`,
      x: () => x,
      nodes: () => [nativeBox(x)],
    });
  assert.deepEqual((await verify(left)).findings, []);
  const cells = sizes.flatMap((size) => ['light', 'dark', 'large-text'].map((name) => `${target}-${size}-${name}`));
  const { findings } = await verify(8 - left);
  assert.deepEqual(
    findings.map(({ check, cell }) => [check, cell]),
    cells.flatMap((cell) => [
      ['parity.rect', cell],
      ['parity.pixel', cell],
    ]),
  );
});
