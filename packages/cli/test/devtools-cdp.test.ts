import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { createDevToolsServer, isAllowedLoopbackHost } from '../src/devtools/cdp-server.ts';
import { buildCpuProfile } from '../src/devtools/cpu-profile.ts';
import { buildSamplingHeapProfile, buildV8HeapSnapshot } from '../src/devtools/heap-snapshot.ts';
import {
  findChromeExecutable,
  isSafeLaunchUrl,
  launchChromeDevTools,
} from '../src/devtools/chrome-launcher.ts';
import { isAllowedDevToolsOrigin } from '../src/devtools/ws-server.ts';
import { devControlServer, encodeFrame, frameReader } from '../src/dev-protocol.ts';
import { createNativeCdpBridge, parseNativeDevEvent } from '../src/dev-native-bridge.ts';
import { DevSourceMapIndex } from '../src/dev-symbolicate.ts';
import { type BakePlugin, resolvePlugins } from '../src/plugin.ts';

function makeDemoProject() {
  const root = mkdtempSync(join(tmpdir(), 'bake-cdp-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo-app' }));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'App.tsx'), 'export function App() { return "hi"; }\n');
  return root;
}

describe('BakePlugin resolution & CDP Server', () => {
  test('resolvePlugins flattens arrays, filters by apply, and orders by enforce', () => {
    const p1: BakePlugin = { name: 'normal-1' };
    const p2: BakePlugin = { name: 'pre-1', enforce: 'pre' };
    const p3: BakePlugin = { name: 'post-1', enforce: 'post' };
    const p4: BakePlugin = { name: 'build-only', apply: 'build' };
    const p5: BakePlugin = { name: 'ios-only', apply: ({ targets }) => targets.includes('ios') };

    const devMac = resolvePlugins([p1, [false, null, p2, p3], p4, p5], { command: 'dev', targets: ['mac'] });
    assert.deepEqual(
      devMac.map((p) => p.name),
      ['pre-1', 'normal-1', 'post-1'],
    );

    const buildIos = resolvePlugins([p1, p2, p4, p5], { command: 'build', targets: ['ios'] });
    assert.deepEqual(
      buildIos.map((p) => p.name),
      ['pre-1', 'normal-1', 'build-only', 'ios-only'],
    );

    assert.throws(() => resolvePlugins([{ name: '' }]), /non-empty `name`/);
  });

  test('serves /json/list, /devtools/*, rejects DNS-rebinding Host headers, mounts BakePlugin, and runs 5-panel CDP', async () => {
    const root = makeDemoProject();
    let reloadCount = 0;
    let disposed = false;

    const customPlugin: BakePlugin = {
      name: 'demo:devtools-ext',
      apply: 'dev',
      configureDevTools(api) {
        api.addMiddleware((_req, res, pathname) => {
          if (pathname === '/__custom/ping') {
            res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
            return true;
          }
          return false;
        });
        api.addEmbedderScript('globalThis.__CUSTOM_EMBEDDER__ = true;');
        api.addNativeDevPreamble('globalThis.__CUSTOM_NATIVE_PREAMBLE__ = true;');
        api.addWebDevPreamble('window.__CUSTOM_WEB_PREAMBLE__ = true;');
        api.addDevOnlyModulePattern(/\/custom-dev-only\//);
        api.onClose(() => {
          disposed = true;
        });
      },
    };

    const server = await createDevToolsServer({
      projectRoot: root,
      port: 0,
      targets: ['windows'],
      plugins: [customPlugin],
      onReloadRequest: () => {
        reloadCount++;
      },
    });

    const addedBindings: string[] = [];
    let gcCount = 0;
    server.registerTarget({
      id: 'windows',
      title: 'BakeNative (windows)',
      platform: 'windows',
      async evaluate(expr) {
        if (expr === '2 + 2') return { result: { type: 'number', value: 4, description: '4' } };
        return { result: { type: 'string', value: `eval:${expr}` } };
      },
      addBinding(name) {
        addedBindings.push(name);
      },
      listScripts() {
        return [{ scriptId: 'src/App.tsx', url: 'bakenative://app/src/App.tsx', absPath: join(root, 'src', 'App.tsx') }];
      },
      async getHeapUsage() {
        return { usedSize: 2048, totalSize: 8192 };
      },
      async collectGarbage() {
        gcCount++;
      },
      async takeHeapSnapshot() {
        return {
          nodes: [
            { id: 1, type: 'object', name: 'globalThis', selfSize: 128 },
            { id: 2, type: 'object', name: 'DemoStore', selfSize: 4096 },
          ],
          edges: [{ from: 1, to: 2, type: 'property', nameOrIndex: 'store' }],
        };
      },
      async stopHeapSampling() {
        return [{ name: 'DemoStore', selfSize: 4096 }];
      },
      async stopProfiler() {
        return {
          startTimeUs: 1000,
          endTimeUs: 5000,
          samples: [
            { timestampUs: 2000, frames: [{ functionName: 'render', url: 'bakenative://app/src/App.tsx', lineNumber: 0, columnNumber: 0 }] },
            { timestampUs: 4000, frames: [] },
          ],
        };
      },
    });

    // BakePlugin hooks wired
    assert.deepEqual(server.pluginNames, ['demo:devtools-ext']);
    assert.match(server.nativeDevPreamble(), /__CUSTOM_NATIVE_PREAMBLE__/);
    assert.match(server.webDevPreamble(), /__CUSTOM_WEB_PREAMBLE__/);
    assert.equal(server.devOnlyModulePatterns().length, 1);

    const customPing = await fetch(`${server.baseUrl}/__custom/ping`);
    assert.equal(customPing.status, 200);
    assert.deepEqual(await customPing.json(), { ok: true });

    // DNS-rebinding Host header guard
    assert.equal(isAllowedLoopbackHost('127.0.0.1:8097'), true);
    assert.equal(isAllowedLoopbackHost('localhost:8097'), true);
    assert.equal(isAllowedLoopbackHost('[::1]:8097'), true);
    assert.equal(isAllowedLoopbackHost('evil.example.com:8097'), false);

    // Raw TCP request with evil Host header gets 403
    const evilResp = await new Promise<string>((resolve) => {
      const sock = createConnection({ host: '127.0.0.1', port: server.port }, () => {
        sock.write('GET /json/list HTTP/1.1\r\nHost: evil.attacker.test:8097\r\nConnection: close\r\n\r\n');
      });
      let out = '';
      sock.on('data', (c) => (out += c.toString('utf8')));
      sock.on('end', () => resolve(out));
    });
    assert.match(evilResp, /^HTTP\/1\.1 403 Forbidden/);

    // HTTP discovery endpoints
    const listRes = await fetch(`${server.baseUrl}/json/list`);
    assert.equal(listRes.status, 200);
    const targets = await listRes.json();
    assert.equal(targets.length, 1);
    assert.equal(targets[0].id, 'windows');
    assert.equal(
      targets[0].devtoolsFrontendUrl,
      `${server.baseUrl}/devtools/js_app.html?ws=127.0.0.1:${server.port}/inspector/debug/windows`,
    );
    assert.match(targets[0].devtoolsFrontendUrlCompat, /^devtools:\/\/devtools\/bundled\/inspector\.html/);
    assert.deepEqual(targets[0].metadata.plugins, ['demo:devtools-ext']);

    // HTTP Chromium DevTools frontend (@bake-native/debugger-frontend) + plugin embedder script
    const dtHtml = await fetch(`${server.baseUrl}/devtools/js_app.html`);
    assert.equal(dtHtml.status, 200);
    assert.match(await dtHtml.text(), /entrypoints\/js_app\/js_app\.js/);
    const dtEmbedder = await fetch(`${server.baseUrl}/devtools/embedder-static/embedderScript.js`);
    assert.equal(dtEmbedder.status, 200);
    assert.match(await dtEmbedder.text(), /__CUSTOM_EMBEDDER__/);

    const verRes = await fetch(`${server.baseUrl}/json/version`);
    assert.equal(verRes.status, 200);
    const ver = await verRes.json();
    assert.equal(ver['Protocol-Version'], '1.3');

    // Reload endpoint blocks cross-origin CSRF
    const csrfReload = await fetch(`${server.baseUrl}/__bake/reload`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(csrfReload.status, 403);
    assert.equal(reloadCount, 0);

    const reloadRes = await fetch(`${server.baseUrl}/__bake/reload`, { method: 'POST' });
    assert.equal(reloadRes.status, 204);
    assert.equal(reloadCount, 1);

    // Origin guard
    assert.equal(isAllowedDevToolsOrigin('https://evil.example.com'), false);
    assert.equal(isAllowedDevToolsOrigin('chrome-extension://abcdefghijklmnop'), false);
    assert.equal(isAllowedDevToolsOrigin('http://127.0.0.1:8097'), true);
    assert.equal(isAllowedDevToolsOrigin('devtools://devtools'), true);
    assert.equal(isAllowedDevToolsOrigin(undefined), true);

    // Buffered console + network events before client connects (isolated per target)
    server.emitConsole('windows', 'log', [{ type: 'string', value: 'early log' }]);
    server.emitNetworkEvent('windows', {
      phase: 'request',
      requestId: 'early-net-1',
      url: 'https://api.example.com/items',
      method: 'GET',
      requestHeaders: { Accept: 'application/json' },
    });
    server.emitNetworkEvent('windows', {
      phase: 'response',
      requestId: 'early-net-1',
      url: 'https://api.example.com/items',
      status: 200,
      statusText: 'OK',
      responseHeaders: { 'content-type': 'application/json' },
      mimeType: 'application/json',
      responseBody: '{"ok":true}',
    });
    // Another target's body must NOT leak into windows
    server.emitNetworkEvent('ios', {
      phase: 'response',
      requestId: 'ios-secret-req',
      url: 'https://api.example.com/secret',
      status: 200,
      responseBody: '{"secret":"ios"}',
    });

    const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    const received: any[] = [];
    const waiters: { pred: (m: any) => boolean; resolve: (m: any) => void }[] = [];
    ws.addEventListener('message', (ev: MessageEvent) => {
      const parsed = JSON.parse(String(ev.data));
      received.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].pred(parsed)) {
          const w = waiters.splice(i, 1)[0];
          w.resolve(parsed);
        }
      }
    });
    const waitFor = (pred: (m: any) => boolean) =>
      new Promise<any>((resolve, reject) => {
        const hit = received.find(pred);
        if (hit) return resolve(hit);
        const timer = setTimeout(() => reject(new Error('timeout waiting for CDP message')), 5000);
        waiters.push({
          pred,
          resolve: (m) => {
            clearTimeout(timer);
            resolve(m);
          },
        });
      });

    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    // Runtime.enable -> context created + buffered early log replayed
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable' }));
    const ctxEv = await waitFor((m) => m.method === 'Runtime.executionContextCreated');
    assert.equal(ctxEv.params.context.id, 1);
    const replayLog = await waitFor((m) => m.method === 'Runtime.consoleAPICalled');
    assert.equal(replayLog.params.args[0].value, 'early log');

    // Runtime.evaluate
    ws.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression: '2 + 2' } }));
    const evalRes = await waitFor((m) => m.id === 2);
    assert.equal(evalRes.result.result.value, 4);

    // Runtime.addBinding + Runtime.bindingCalled
    ws.send(JSON.stringify({ id: 3, method: 'Runtime.addBinding', params: { name: '__CUSTOM_BINDING__' } }));
    await waitFor((m) => m.id === 3);
    assert.deepEqual(addedBindings, ['__CUSTOM_BINDING__']);

    server.emitBindingCalled('windows', '__CUSTOM_BINDING__', '{"hi":1}');
    const bindEv = await waitFor((m) => m.method === 'Runtime.bindingCalled');
    assert.equal(bindEv.params.name, '__CUSTOM_BINDING__');

    // Debugger.enable + getScriptSource + breakpoints
    ws.send(JSON.stringify({ id: 4, method: 'Debugger.enable' }));
    const scriptEv = await waitFor((m) => m.method === 'Debugger.scriptParsed' && m.params.url === 'bakenative://app/src/App.tsx');
    ws.send(JSON.stringify({ id: 5, method: 'Debugger.getScriptSource', params: { scriptId: scriptEv.params.scriptId } }));
    const srcRes = await waitFor((m) => m.id === 5);
    assert.match(srcRes.result.scriptSource, /export function App/);

    ws.send(JSON.stringify({ id: 51, method: 'Debugger.setBreakpointByUrl', params: { url: 'bakenative://app/src/App.tsx', lineNumber: 0 } }));
    const bpRes = await waitFor((m) => m.id === 51);
    assert.equal(bpRes.result.locations[0].scriptId, 'src/App.tsx');
    ws.send(JSON.stringify({ id: 52, method: 'Debugger.removeBreakpoint', params: { breakpointId: bpRes.result.breakpointId } }));
    await waitFor((m) => m.id === 52);

    // Network.enable replays buffered request + getResponseBody enforces per-target isolation
    ws.send(JSON.stringify({ id: 53, method: 'Network.enable' }));
    await waitFor((m) => m.method === 'Network.requestWillBeSent' && m.params.requestId === 'early-net-1');
    await waitFor((m) => m.method === 'Network.responseReceived' && m.params.requestId === 'early-net-1');
    ws.send(JSON.stringify({ id: 54, method: 'Network.getResponseBody', params: { requestId: 'early-net-1' } }));
    const bodyRes = await waitFor((m) => m.id === 54);
    assert.equal(bodyRes.result.body, '{"ok":true}');

    ws.send(JSON.stringify({ id: 540, method: 'Network.getResponseBody', params: { requestId: 'ios-secret-req' } }));
    const crossBody = await waitFor((m) => m.id === 540);
    assert.ok(crossBody.error || crossBody.result?.body === '', 'cross-target response bodies must be isolated');

    // Memory: getHeapUsage, collectGarbage, takeHeapSnapshot (progress before chunks!), sampling
    ws.send(JSON.stringify({ id: 55, method: 'Runtime.getHeapUsage' }));
    const usageRes = await waitFor((m) => m.id === 55);
    assert.deepEqual(usageRes.result, { usedSize: 2048, totalSize: 8192 });

    ws.send(JSON.stringify({ id: 56, method: 'HeapProfiler.collectGarbage' }));
    await waitFor((m) => m.id === 56);
    assert.equal(gcCount, 1);

    ws.send(JSON.stringify({ id: 57, method: 'HeapProfiler.takeHeapSnapshot', params: { reportProgress: true } }));
    await waitFor((m) => m.id === 57);
    const progIdx = received.findIndex((m) => m.method === 'HeapProfiler.reportHeapSnapshotProgress' && m.params.finished === true);
    const chunkIdx = received.findIndex((m) => m.method === 'HeapProfiler.addHeapSnapshotChunk');
    assert.ok(progIdx >= 0 && chunkIdx > progIdx, 'reportHeapSnapshotProgress(finished:true) must precede chunks');
    const fullSnap = JSON.parse(
      received
        .filter((m) => m.method === 'HeapProfiler.addHeapSnapshotChunk')
        .map((m) => m.params.chunk)
        .join(''),
    );
    assert.ok(fullSnap.strings.includes('DemoStore'));

    ws.send(JSON.stringify({ id: 58, method: 'HeapProfiler.startSampling' }));
    await waitFor((m) => m.id === 58);
    ws.send(JSON.stringify({ id: 59, method: 'HeapProfiler.stopSampling' }));
    const sampRes = await waitFor((m) => m.id === 59);
    assert.equal(sampRes.result.profile.head.children[0].callFrame.functionName, 'DemoStore');

    // Performance: Profiler.start / stop -> V8 CpuProfile
    ws.send(JSON.stringify({ id: 60, method: 'Profiler.enable' }));
    await waitFor((m) => m.id === 60);
    ws.send(JSON.stringify({ id: 61, method: 'Profiler.start' }));
    await waitFor((m) => m.id === 61);
    ws.send(JSON.stringify({ id: 62, method: 'Profiler.stop' }));
    const profRes = await waitFor((m) => m.id === 62);
    assert.ok(profRes.result.profile.nodes.some((n: any) => n.callFrame.functionName === 'render'));
    assert.equal(profRes.result.profile.samples.length, 2);

    // Source-mapped exceptionThrown normalizes URL to bakenative://app/<file>
    server.emitException('windows', {
      kind: 'hmr',
      title: 'ReferenceError: x is not defined',
      message: 'x is not defined',
      target: 'windows',
      timestamp: Date.now(),
      frames: [{ functionName: 'App', file: 'src/App.tsx', line: 5, column: 3, isApp: true, symbolicated: true }],
      codeFrame: null,
    });
    const excEv = await waitFor((m) => m.method === 'Runtime.exceptionThrown');
    assert.equal(excEv.params.exceptionDetails.stackTrace.callFrames[0].url, 'bakenative://app/src/App.tsx');
    assert.equal(excEv.params.exceptionDetails.stackTrace.callFrames[0].lineNumber, 4);

    // notifyTargetReloaded emits executionContextsCleared + new executionContextCreated
    server.notifyTargetReloaded('windows');
    await waitFor((m) => m.method === 'Runtime.executionContextsCleared');
    const newCtx = await waitFor((m) => m.method === 'Runtime.executionContextCreated' && m.params.context.id > 1);
    assert.ok(newCtx.params.context.id >= 2);

    ws.close();
    await server.close();
    assert.equal(disposed, true);
  });
});

describe('chrome-launcher, HeapSnapshot/CpuProfile hardening & dev-native-bridge', () => {
  test('chrome-launcher validates local URLs and spawns Chrome with correct flags', () => {
    assert.equal(isSafeLaunchUrl('http://127.0.0.1:8097/devtools/js_app.html?ws=127.0.0.1:8097/inspector/debug/ios'), true);
    assert.equal(isSafeLaunchUrl('devtools://devtools/bundled/js_app.html?ws=127.0.0.1:8097/inspector/debug'), true);
    assert.equal(isSafeLaunchUrl('https://evil.example/'), false);
    assert.equal(isSafeLaunchUrl('javascript:alert(1)'), false);
    assert.equal(isSafeLaunchUrl('http://127.0.0.1:8097/;calc.exe'), false);
    assert.equal(isSafeLaunchUrl('http://127.0.0.1:8097/$(whoami)'), false);

    const spawned: { cmd: string; args: string[] }[] = [];
    const deps = {
      platform: 'win32' as const,
      env: { BAKE_DEVTOOLS_BROWSER: 'C:\\FakeChrome\\chrome.exe' },
      exists: (p: string) => p === 'C:\\FakeChrome\\chrome.exe',
      spawnProcess: (cmd: string, args: string[]) => {
        spawned.push({ cmd, args });
      },
    };
    assert.equal(findChromeExecutable(deps), 'C:\\FakeChrome\\chrome.exe');

    const r1 = launchChromeDevTools({ url: 'http://localhost:5180/', mode: 'web-with-devtools' }, deps);
    assert.equal(r1.launched, true);
    assert.deepEqual(spawned[0].args, ['--auto-open-devtools-for-tabs', 'http://localhost:5180/']);

    const r2 = launchChromeDevTools({ url: 'http://127.0.0.1:8097/devtools/js_app.html', mode: 'devtools-app' }, deps);
    assert.equal(r2.launched, true);
    assert.deepEqual(spawned[1].args, ['--app=http://127.0.0.1:8097/devtools/js_app.html']);

    const r3 = launchChromeDevTools(
      { url: 'http://127.0.0.1:8097/devtools/js_app.html?ws=127.0.0.1:8097/inspector/debug/ios', mode: 'browser-tab' },
      deps,
    );
    assert.equal(r3.launched, true);
    assert.deepEqual(spawned[2].args, [
      'http://127.0.0.1:8097/devtools/js_app.html?ws=127.0.0.1:8097/inspector/debug/ios',
    ]);
  });

  test('HeapSnapshot & CpuProfile sanitize negative/float/NaN/Infinity inputs and never drift timeDeltas', () => {
    // HeapSnapshot: negative/NaN/Infinity/float selfSize & raw node id=0 must stay non-negative integers with unique IDs
    const snap = JSON.parse(
      buildV8HeapSnapshot({
        nodes: [
          { id: 0, type: 'object', name: 'ZeroIdNode', selfSize: -42.7 },
          { id: 1, type: 'object', name: 'FloatNode', selfSize: 34.9 },
          { id: 2, type: 'string', name: 'InfNode', selfSize: Number.POSITIVE_INFINITY },
        ],
        edges: [{ from: 0, to: 1, type: 'element', nameOrIndex: -5 }],
      }),
    );
    assert.equal(snap.snapshot.node_count, 4); // synthetic root + 3 nodes
    for (const v of snap.nodes) {
      assert.ok(Number.isInteger(v) && v >= 0, `nodes[] must contain non-negative integers, got ${v}`);
    }
    for (const v of snap.edges) {
      assert.ok(Number.isInteger(v) && v >= 0, `edges[] must contain non-negative integers, got ${v}`);
    }
    // Check node IDs (field index 2 in each 6-field node record) are strictly unique
    const ids = new Set<number>();
    const stride = snap.snapshot.meta.node_fields.length;
    for (let i = 0; i < snap.nodes.length; i += stride) ids.add(snap.nodes[i + 2]);
    assert.equal(ids.size, 4);

    const heapSample = buildSamplingHeapProfile([{ name: 'Widget', selfSize: 1024 }]);
    assert.equal(heapSample.samples[0].size, 1024);

    // CpuProfile: out-of-order timestamps & NaN must never make sum(timeDeltas) exceed endTime - startTime
    const cpu = buildCpuProfile({
      startTimeUs: 10_000,
      endTimeUs: 50_000,
      samples: [
        { timestampUs: 20_000, frames: [{ functionName: 'a', url: 'app.tsx', lineNumber: 1, columnNumber: 0 }] },
        { timestampUs: 15_000, frames: [{ functionName: 'b', url: 'app.tsx', lineNumber: 2, columnNumber: 0 }] },
        { timestampUs: 15_000, frames: [{ functionName: 'c', url: 'app.tsx', lineNumber: 3, columnNumber: 0 }] },
      ],
    });
    const deltaSum = cpu.timeDeltas.reduce((a, b) => a + b, 0);
    assert.ok(cpu.startTime + deltaSum <= cpu.endTime, 'timeDeltas must never drift past endTime');
    assert.ok(cpu.timeDeltas.every((d) => Number.isInteger(d) && d > 0));

    const emptyCpu = buildCpuProfile({ startTimeUs: 0, endTimeUs: 5000, samples: [] });
    assert.equal(emptyCpu.samples.length, 2);
  });

  test('dev-native-bridge parses control events, round-trips CDP evaluate, and resolves fallbacks on dispose()', async () => {
    assert.equal(parseNativeDevEvent('normal console log'), null);
    const ev = parseNativeDevEvent('\u0001bake:dev {"type":"reloadRequest"}');
    assert.deepEqual(ev, { type: 'reloadRequest' });

    let bridge!: ReturnType<typeof createNativeCdpBridge>;
    const control = await devControlServer({
      frame(_host, header) {
        if (header.type === 'console') {
          const parsed = parseNativeDevEvent(String(header.text ?? ''));
          if (parsed) bridge.handleEvent(parsed);
        }
      },
    });
    onTestFinished(() => control.close());

    bridge = createNativeCdpBridge({
      target: 'windows',
      getHost: () => control.host('windows'),
      sourceMapIndex: new DevSourceMapIndex(tmpdir()),
    });

    const sock = createConnection({ host: '127.0.0.1', port: control.port });
    onTestFinished(() => sock.destroy());
    await new Promise<void>((resolve) => sock.once('connect', resolve));
    sock.write(encodeFrame({ type: 'hello', platform: 'windows', protocol: 1, build: 1 }));

    const receivedScripts: string[] = [];
    const read = frameReader((header, payload) => {
      if (header.type === 'js') {
        const js = payload.toString('utf8');
        receivedScripts.push(js);
        sock.write(encodeFrame({ type: 'applied', seq: header.seq, level: 0, ms: 0.5 }));
        const m = /evalForCdp\((\d+),/.exec(js);
        if (m) {
          sock.write(
            encodeFrame({
              type: 'console',
              level: 'log',
              text: `\u0001bake:dev ${JSON.stringify({ type: 'cdpEvalResult', id: Number(m[1]), result: { type: 'number', value: 99 } })}`,
            }),
          );
        }
      }
    });
    sock.on('data', (chunk) => read(chunk));

    for (let i = 0; i < 40 && !control.host('windows'); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const reply = await bridge.adapter.evaluate!('33 * 3');
    assert.equal(reply.result?.value, 99);

    // Pending typed RPC (e.g. takeHeapSnapshot) resolves cleanly with valid fallback on dispose()
    const pendingSnap = bridge.adapter.takeHeapSnapshot!();
    bridge.dispose();
    const fallbackSnap = await pendingSnap;
    assert.deepEqual(fallbackSnap, { nodes: [], edges: [] });
  });
});
