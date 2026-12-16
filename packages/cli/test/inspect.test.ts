// pnpm exec vitest run packages/cli/test/inspect.test.ts
// `bake inspect`: argument handling, transport choice, and the CLI end to end against
// fake debug apps (Windows named pipes speaking the inspect line protocol). Misuse fails closed:
// a clear message and exit status 2, never a guess.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { encodeBaked, TAG_ID } from '@bake-native/core/host';
import { connect, parseArgs, parseRef, pick, pickPipe, readDiscovery, selectOutput } from '../cli/client.ts';

const here = dirname(fileURLToPath(import.meta.url));
const q = (args) => parseArgs(args).query;

test('queries from arguments', () => {
  assert.deepEqual(q(['tree']), { query: 'tree' });
  assert.deepEqual(q(['node', '@e12']), { query: 'node', id: 12 });
  assert.deepEqual(q(['node', 'e3']), { query: 'node', id: 3 });
  assert.deepEqual(q(['perf', 'on']), { query: 'perf', monitor: 'on' });
  assert.deepEqual(q(['perf', '--history']), { query: 'perf', history: true });
  assert.deepEqual(q(['perf', 'on', '--history']), { query: 'perf', monitor: 'on', history: true });
  assert.deepEqual(q(['clock']), { query: 'clock' });
  assert.deepEqual(q(['clock', 'driven']), { query: 'clock', op: 'driven' });
  assert.deepEqual(q(['clock', 'advance', '250']), { query: 'clock', op: 'advance', ms: 250 });
  assert.deepEqual(q(['clock', 'settle']), { query: 'clock', op: 'settle' });
  assert.deepEqual(q(['clock', 'until', 'text', 'Count: 3', '--max', '5000']), {
    query: 'clock',
    op: 'until',
    until: { text: 'Count: 3' },
    max_ms: 5000,
  });
  assert.deepEqual(q(['clock', 'until', 'net-idle']), { query: 'clock', op: 'until', until: { net_idle: true } });
  assert.deepEqual(q(['net', 'route', '*/api/*', '--json', '{"a":1}', '--status', '201', '--delay', '50']), {
    query: 'net',
    op: 'route',
    match: { url: '*/api/*' },
    fulfill: { status: 201, json: { a: 1 } },
    delay_ms: 50,
  });
  assert.deepEqual(q(['net', 'route', '*', '--abort', '--times', '2']), {
    query: 'net',
    op: 'route',
    match: { url: '*' },
    abort: true,
    times: 2,
  });
  assert.deepEqual(q(['net', 'route', '*', '--abort']), {
    query: 'net',
    op: 'route',
    match: { url: '*' },
    abort: true,
  });
  assert.deepEqual(q(['net', 'route', '--abort', '*/api/*']), {
    query: 'net',
    op: 'route',
    match: { url: '*/api/*' },
    abort: true,
  });
  assert.deepEqual(q(['net', 'route', '*', '--abort-code', 'timedout', '--method', 'post']), {
    query: 'net',
    op: 'route',
    match: { url: '*', method: 'post' },
    abort: 'timedout',
  });
  assert.deepEqual(q(['net', 'route', '*', '--continue', '--times', '2']), {
    query: 'net',
    op: 'route',
    match: { url: '*' },
    continue: true,
    times: 2,
  });
  assert.deepEqual(q(['net', 'unroute']), { query: 'net', op: 'unroute', match: {} });
  assert.deepEqual(q(['net', 'requests', '--clear']), { query: 'net', op: 'requests', clear: true });
  assert.deepEqual(q(['prefer']), { query: 'prefer' });
  assert.deepEqual(q(['prefer', '--scheme', 'dark', '--font-scale', '1.5', '--locale', 'ko-KR']), {
    query: 'prefer',
    scheme: 'dark',
    font_scale: 1.5,
    locale: 'ko-KR',
  });
  assert.deepEqual(q(['prefer', '--scheme', 'system', '--locale', 'system']), {
    query: 'prefer',
    scheme: null,
    locale: null,
  });
  assert.deepEqual(q(['state']), { query: 'state' });
  assert.deepEqual(q(['errors']), { query: 'errors' });
  assert.deepEqual(q(['errors', '--clear']), { query: 'errors', clear: true });
  assert.deepEqual(q(['capture']), { query: 'capture' });
  assert.deepEqual(q(['capture', '/tmp/shot.png']), { query: 'capture', path: resolve('/tmp/shot.png') });
  // The app writes the file from its own directory, so the path is made absolute here.
  assert.deepEqual(q(['capture', 'shot.png']), { query: 'capture', path: join(process.cwd(), 'shot.png') });
  assert.deepEqual(q(['state', 'todos', 'user.name']), { query: 'state', names: ['todos', 'user.name'] });
  assert.deepEqual(q(['act', 'fill', 'e7', 'hello world']), {
    query: 'act',
    action: 'fill',
    id: 7,
    value: 'hello world',
  });
  assert.deepEqual(q(['baked', 'dist/ios/frame.baked', '--node', '#2', '--styles', '--css', '--json']), {
    query: 'baked',
    path: 'dist/ios/frame.baked',
    node: 2,
    styles: true,
    attrs: false,
    css: true,
    strict: false,
    json: true,
    ui: false,
    open: false,
    params: [],
  });
  assert.deepEqual(q(['baked', 'dist/ios', '--open', '--port', '4321', '--param', '?tab=recent', '--param', ':id=7']), {
    query: 'baked',
    path: 'dist/ios',
    styles: false,
    attrs: false,
    css: false,
    strict: false,
    json: false,
    ui: false,
    open: true,
    port: 4321,
    params: ['?tab=recent', ':id=7'],
  });
  assert.deepEqual(q(['--query', '{"query":"node","id":3}']), { query: 'node', id: 3 });
  const { opts } = parseArgs(['tree', '--pid', '42', '--target', 'android', '--device', 'emulator-5554', '--full']);
  assert.deepEqual(opts, { pid: 42, target: 'android', device: 'emulator-5554', pipe: null, full: true });
});

test('misuse is refused with a clear message, never guessed', () => {
  const cases = [
    [[], /No matching command or argument/],
    [['bogus'], /Unexpected option or argument: "bogus"/],
    [['baked', 'frame.baked', '--pid', '1'], /does not take --pid/],
    [['baked', 'frame.baked', '--target', 'ios'], /does not take --target/],
    [['baked', 'frame.baked', '--node', 'bad'], /Expected a node index/],
    [['baked', 'frame.baked', '--port', '4321'], /--port requires --ui or --open/],
    [['baked', 'frame.baked', '--param', '?a=1'], /--param requires --ui or --open/],
    [['baked', 'frame.baked', '--ui', '--json'], /--ui\/--open cannot be combined/],
    [['perf', 'maybe'], /Expected one of "on" and "off"/],
    [['tree', 'on'], /Unexpected option or argument: "on"/],
    [['errors', 'all'], /Unexpected option or argument: "all"/],
    [['node'], /Expected a `REF`/],
    [['node', 'x7'], /expected a node id or ref/i],
    [['node', '0'], /expected a node id or ref/i],
    [['clock', 'advance'], /Expected a `MS`/],
    [['clock', 'advance', '-5'], /Unexpected option or argument: "-5"/],
    [['clock', 'until', 'text'], /Expected a `STRING`/],
    [['clock', 'until', 'idle', 'now'], /Unexpected option or argument: "now"/],
    [['clock', 'fast'], /Unexpected option or argument: "fast"/],
    [['clock', '--step', '5'], /Unexpected option or argument: "--step"/],
    [['net', 'route', '*'], /exactly one of/],
    [['net', 'route', '*', '--abort', '--continue'], /exactly one of/],
    [['net', 'route', '*', '--json', '{'], /--json.*Not a valid JSON/],
    [['net', 'route', '*', '--status', '99'], /--status.*greater than or equal to 200/],
    [['net', 'unroute', '--method', 'GET'], /--method needs the url glob/],
    [['net', 'flush'], /Unexpected option or argument: "flush"/],
    [['prefer', '--scheme', 'blue'], /--scheme.*"dark", "light", and "system"/],
    [['prefer', '--font-scale', '9'], /less than or equal to 4/],
    [['prefer', '--locale', 'not a tag'], /--locale[\s\S]*BCP 47/],
    [['state', 'a b'], /exposed state key/],
    [['act', 'tap', '3'], /Unexpected option or argument: "tap"/],
    [['act', 'fill', '3'], /Expected a `STRING`/],
    [['net', 'route', '*', '--status', '200.5'], /--status.*valid integer/],
    [['net', 'route', '*', '--abort', '--times', '1.5'], /--times.*valid integer/],
    [['clock', 'until', 'timers', '1.5'], /valid integer/],
    [['list', '--pid', '1'], /does not take --pid/],
    [['tree', '--pid', '0'], /--pid.*greater than or equal to 1/],
    [['--pid', 'x', 'perf'], /--pid.*valid integer/],
    [['tree', '--target', 'linux'], /--target.*Expected one of/],
    [['tree', '--target', 'mac', '--device', 'X'], /--device names an Android serial/],
    [['tree', '--target', 'android', '--pipe', 'p'], /--pipe is the Windows transport/],
    [['tree', '--pid', '1', '--pid', '2'], /--pid.*cannot be used multiple times/],
    [['tree', '--bogus'], /Unexpected option or argument: "--bogus"/],
    [['tree', '--scheme', 'dark'], /Unexpected option or argument: "--scheme"/],
    [['--query', '[1]'], /expected an object with a "query" string/],
    [['--query', '{"query":"a"}', 'perf'], /cannot be used together/],
  ];
  for (const [args, message] of cases) assert.throws(() => parseArgs(args), message, JSON.stringify(args));
  assert.throws(() => parseRef('@x1'), /expected a node id/);
});

test('one app or a clear error: --pid when several run', () => {
  const names = ['bakenative-inspect-10', 'other-pipe', 'bakenative-inspect-x'];
  assert.deepEqual(pickPipe(names, null), { pipe: 'bakenative-inspect-10' });
  assert.deepEqual(pickPipe(names, 10), { pipe: 'bakenative-inspect-10' });
  assert.match(pickPipe(names, 11).error, /no debug BakeNative app with pid 11 \(running: 10\)/);
  assert.match(pickPipe(['a'], null).error, /no debug BakeNative app is running/);
  assert.match(
    pickPipe(['bakenative-inspect-1', 'bakenative-inspect-2'], null).error,
    /several debug BakeNative apps are running \(pids 1, 2\): pass --pid/,
  );
  assert.match(pick([], 3, () => ({})).error, /running: none/);
});

test('Apple discovery files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-inspect-'));
  try {
    writeFileSync(join(dir, '11.json'), JSON.stringify({ pid: 11, port: 50001, token: 't', platform: 'macos' }));
    writeFileSync(
      join(dir, '12.json'),
      JSON.stringify({ pid: 12, port: 50002, token: 't', platform: 'ios-sim', device: 'UDID' }),
    );
    writeFileSync(join(dir, '13.json'), '{ half');
    writeFileSync(join(dir, 'notes.txt'), 'x');
    const up = () => true;
    assert.deepEqual(
      readDiscovery(dir, undefined, up)
        .map((d) => d.pid)
        .sort(),
      [11, 12],
    );
    assert.deepEqual(
      readDiscovery(dir, 'ios-sim', up).map((d) => d.pid),
      [12],
    );
    assert.deepEqual(readDiscovery(join(dir, 'missing')), []);
    // A file left by an app that is gone (killed: its exit handler never ran) is no app.
    assert.deepEqual(
      readDiscovery(dir, undefined, (pid) => pid === 12).map((d) => d.pid),
      [12],
    );
    writeFileSync(
      join(dir, `${process.pid}.json`),
      JSON.stringify({ pid: process.pid, port: 50003, token: 't', platform: 'macos' }),
    );
    assert.ok(
      readDiscovery(dir, 'macos').some((d) => d.pid === process.pid),
      'a live pid is kept by default',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('printing: perf prints the monitor, tree the root, unless --full', () => {
  const reply = { commits: 3, monitor: { ui: { fps: 60 } } };
  assert.deepEqual(selectOutput({ query: 'perf' }, reply, false), { ui: { fps: 60 } });
  assert.deepEqual(selectOutput({ query: 'perf' }, reply, true), reply);
  assert.deepEqual(selectOutput({ query: 'tree' }, { nodes: 2, root: { role: 'root' } }, false), { role: 'root' });
  // A release core has no monitor and no root: the whole reply shows that.
  assert.deepEqual(selectOutput({ query: 'perf' }, { commits: 1 }, false), { commits: 1 });
  assert.deepEqual(selectOutput({ query: 'tree' }, { nodes: 1 }, false), { nodes: 1 });
});

// --- end to end: the CLI against fake apps (Windows pipes) ---

const bake = join(here, '../dist/bake.js');
const run = (args) => spawnSync(process.execPath, [bake, 'inspect', ...args], { encoding: 'utf8' });

/** A fake debug app: a pipe that answers each query line with `answer(query)`. */
async function fakeApp(pid, answer) {
  const server = createServer((socket) => {
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      data += chunk;
      if (data.includes('\n')) socket.end(JSON.stringify(answer(JSON.parse(data.split('\n')[0]))) + '\n');
    });
  });
  await new Promise((resolve) => server.listen(`\\\\.\\pipe\\bakenative-inspect-${pid}`, resolve));
  return server;
}

const windows = process.platform === 'win32';

test.skipIf(!windows)('CLI end to end against fake apps', async () => {
  // Pids no real process has, so a debug app running on this machine does not interfere.
  const a = await fakeApp(4000000001, (query) => ({ status: 0, reply: { echo: query, root: { role: 'root' } } }));
  const b = await fakeApp(4000000002, (query) =>
    query.query === 'state'
      ? { status: 7, reply: { error: 'state: the app exposes no state' } }
      : { status: 0, reply: {} },
  );
  try {
    const several = await runAsync(['tree']);
    assert.equal(several.status, 2);
    assert.match(
      several.stderr,
      /several debug BakeNative apps are running \(pids .*4000000001.*4000000002.*\): pass --pid/,
    );

    const tree = await runAsync(['tree', '--pid', '4000000001']);
    assert.equal(tree.status, 0, tree.stderr);
    assert.deepEqual(JSON.parse(tree.stdout), { role: 'root' });

    const raw = await runAsync(['clock', 'advance', '16', '--pid', '4000000001', '--full']);
    assert.deepEqual(JSON.parse(raw.stdout).echo, { query: 'clock', op: 'advance', ms: 16 });

    const refused = await runAsync(['state', '--pid', '4000000002']);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /the core refused the query \(status 7: state: the app exposes no state\)/);

    const gone = await runAsync(['tree', '--pid', '4000000003']);
    assert.equal(gone.status, 2);
    assert.match(gone.stderr, /no debug BakeNative app with pid 4000000003/);

    const misuse = run(['perf', 'maybe']);
    assert.equal(misuse.status, 2);
    assert.match(misuse.stderr, /Expected one of "on" and "off"/);
    assert.equal(misuse.stdout, '');

    const client = await connect({ pid: 4000000001 });
    assert.deepEqual((await client.ask({ query: 'hello' })).reply.echo, { query: 'hello' });
  } finally {
    a.close();
    b.close();
  }
});

test('Apple targets without a running app fail and say where they looked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-inspect-'));
  try {
    mkdirSync(dir, { recursive: true });
    await assert.rejects(
      connect({ target: 'mac', env: { BAKE_INSPECT_DIR: dir } }),
      /no debug BakeNative app is running .*\[macos: discovery in /,
    );
    await assert.rejects(connect({ target: 'ios', env: { BAKE_INSPECT_DIR: dir } }), /an iOS device is not served/);
    await assert.rejects(
      connect({ target: 'ios', pid: 5, env: { BAKE_INSPECT_DIR: dir } }),
      /no debug BakeNative app with pid 5/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI end to end: bake inspect baked inspects offline snapshots without a running app', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-inspect-baked-cli-'));
  try {
    const validPath = join(dir, 'frame.baked');
    const badPath = join(dir, 'broken.baked');
    writeFileSync(
      validPath,
      encodeBaked(
        {
          children: [
            {
              kind: TAG_ID.View,
              className: 'root',
              children: [{ kind: TAG_ID.Text, text: 'Hello Baked', children: [] }],
            },
          ],
        },
        { cssSource: '.root { flex: 1; }', hbcIdentity: 0x1234n, refWidth: 393, refHeight: 852 },
      ),
    );
    writeFileSync(badPath, Buffer.from('not-a-baked-file'));

    const ok = run(['baked', validPath]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /binary \.baked format 2/);
    assert.match(ok.stdout, /#0 View \.root/);
    assert.match(ok.stdout, /#1 Text "Hello Baked"/);

    const asJson = run(['baked', validPath, '--json']);
    assert.equal(asJson.status, 0, asJson.stderr);
    const parsed = JSON.parse(asJson.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.tree[0].children[0].text, 'Hello Baked');

    const oneNode = run(['baked', validPath, '--node', '#1']);
    assert.equal(oneNode.status, 0, oneNode.stderr);
    assert.match(oneNode.stdout, /Node #1 <Text>/);

    const invalid = run(['baked', badPath]);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stdout, /TooShort/);

    const missing = run(['baked', join(dir, 'nope.baked')]);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /path not found/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The CLI in a child process without blocking this one (the fake apps answer from here). */
function runAsync(args) {
  return new Promise((resolve) => {
    import('node:child_process').then(({ execFile }) => {
      execFile(process.execPath, [bake, 'inspect', ...args], { encoding: 'utf8' }, (error, stdout, stderr) => {
        resolve({ status: error ? error.code : 0, stdout, stderr });
      });
    });
  });
}
