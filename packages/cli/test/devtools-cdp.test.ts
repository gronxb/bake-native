import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { createDevToolsServer } from '../src/devtools/cdp-server.ts';
import {
  findChromeExecutable,
  isSafeLaunchUrl,
  launchChromeDevTools,
} from '../src/devtools/chrome-launcher.ts';
import { discoverRozenitePlugins, resolvePluginAssetPath } from '../src/devtools/rozenite.ts';
import { isAllowedDevToolsOrigin } from '../src/devtools/ws-server.ts';
import { devControlServer, encodeFrame, frameReader } from '../src/dev-protocol.ts';
import { createNativeCdpBridge, parseNativeDevEvent } from '../src/dev-native-bridge.ts';
import { DevSourceMapIndex } from '../src/dev-symbolicate.ts';

function makeProjectWithRozenitePlugin() {
  const root = mkdtempSync(join(tmpdir(), 'bake-rozenite-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'demo-app',
      dependencies: {
        '@rozenite/test-plugin': '1.0.0',
        'not-a-plugin': '1.0.0',
      },
    }),
  );
  // Valid scoped Rozenite plugin with dist/rozenite.json + panel HTML
  const pluginDir = join(root, 'node_modules', '@rozenite', 'test-plugin');
  mkdirSync(join(pluginDir, 'dist', 'panels'), { recursive: true });
  writeFileSync(join(pluginDir, 'package.json'), JSON.stringify({ name: '@rozenite/test-plugin', version: '1.0.0' }));
  writeFileSync(
    join(pluginDir, 'dist', 'rozenite.json'),
    JSON.stringify({
      name: '@rozenite/test-plugin',
      panels: [{ name: 'Test Panel', source: './panels/index.html' }],
    }),
  );
  writeFileSync(join(pluginDir, 'dist', 'panels', 'index.html'), '<h1>Test Rozenite Panel</h1>');
  writeFileSync(join(pluginDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_DIST');

  // Non-plugin dependency
  const otherDir = join(root, 'node_modules', 'not-a-plugin');
  mkdirSync(otherDir, { recursive: true });
  writeFileSync(join(otherDir, 'package.json'), JSON.stringify({ name: 'not-a-plugin', version: '1.0.0' }));

  // App source file for Debugger.getScriptSource
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'App.tsx'), 'export function App() { return "hi"; }\n');
  return root;
}

describe('Rozenite plugin discovery & asset path safety', () => {
  test('auto-discovers packages with dist/rozenite.json and blocks path traversal', () => {
    const root = makeProjectWithRozenitePlugin();
    const plugins = discoverRozenitePlugins(root);
    assert.equal(plugins.length, 1);
    assert.equal(plugins[0].name, '@rozenite/test-plugin');
    assert.equal(plugins[0].slug, '@rozenite_test-plugin');
    assert.equal(plugins[0].manifest.panels[0].name, 'Test Panel');

    // Exclude works
    assert.equal(discoverRozenitePlugins(root, { exclude: ['@rozenite/test-plugin'] }).length, 0);

    // Asset resolution allows valid dist file and rejects traversal & drive-letter paths outside dist/
    const valid = resolvePluginAssetPath(plugins[0].distDir, 'panels/index.html');
    assert.ok(valid?.endsWith('index.html'));
    assert.equal(resolvePluginAssetPath(plugins[0].distDir, '../secret.txt'), null);
    assert.equal(resolvePluginAssetPath(plugins[0].distDir, '%2e%2e/secret.txt'), null);
    assert.equal(resolvePluginAssetPath(plugins[0].distDir, '/etc/passwd'), null);
    assert.equal(resolvePluginAssetPath(plugins[0].distDir, 'C:/Windows/win.ini'), null);
  });
});

describe('CDP + Rozenite WebSocket Server', () => {
  test('serves /json/list, /json/version, /rozenite/*, rejects evil Origin, and handles CDP + Rozenite bridge end-to-end', async () => {
    const root = makeProjectWithRozenitePlugin();
    let reloadCount = 0;
    const server = await createDevToolsServer({
      projectRoot: root,
      port: 0,
      onReloadRequest: () => {
        reloadCount++;
      },
    });
    onTestFinished(() => server.close());

    const addedBindings: string[] = [];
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
        return [{ scriptId: 'src/App.tsx', url: 'src/App.tsx', absPath: join(root, 'src', 'App.tsx') }];
      },
    });

    // HTTP discovery endpoints
    const listRes = await fetch(`${server.baseUrl}/json/list`);
    assert.equal(listRes.status, 200);
    const targets = await listRes.json();
    assert.equal(targets.length, 1);
    assert.equal(targets[0].id, 'windows');
    assert.deepEqual(targets[0].metadata.rozenitePlugins, ['@rozenite/test-plugin']);

    const verRes = await fetch(`${server.baseUrl}/json/version`);
    assert.equal(verRes.status, 200);
    const ver = await verRes.json();
    assert.equal(ver['Protocol-Version'], '1.3');

    // Rozenite config + plugin asset + path traversal guard
    const cfgRes = await fetch(`${server.baseUrl}/rozenite/app/config`);
    const cfg = await cfgRes.json();
    assert.deepEqual(cfg.installedPlugins, ['@rozenite/test-plugin']);
    assert.equal(cfg.plugins[0].panels[0].url, '/rozenite/plugins/@rozenite_test-plugin/panels/index.html');

    const panelRes = await fetch(`${server.baseUrl}/rozenite/plugins/@rozenite_test-plugin/panels/index.html`);
    assert.equal(panelRes.status, 200);
    assert.match(await panelRes.text(), /Test Rozenite Panel/);

    const traversalRes = await fetch(`${server.baseUrl}/rozenite/plugins/@rozenite_test-plugin/..%2fsecret.txt`);
    assert.equal(traversalRes.status, 403);
    assert.doesNotMatch(await traversalRes.text(), /TOP_SECRET/);

    const normalizedTraversal = await fetch(`${server.baseUrl}/rozenite/plugins/@rozenite_test-plugin/%2e%2e/secret.txt`);
    assert.ok(normalizedTraversal.status === 403 || normalizedTraversal.status === 404);
    assert.doesNotMatch(await normalizedTraversal.text(), /TOP_SECRET/);

    const shellRes = await fetch(`${server.baseUrl}/rozenite/app`);
    assert.equal(shellRes.status, 200);
    assert.match(await shellRes.text(), /BakeNative DevTools/);

    // Reload endpoint (blocks cross-origin CSRF, allows loopback/absent origin)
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

    // Buffered console message before client connects
    server.emitConsole('windows', 'log', [{ type: 'string', value: 'early log' }]);

    // Connect with Node 24 native WebSocket client!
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

    // Runtime.addBinding + Rozenite Runtime.bindingCalled
    ws.send(JSON.stringify({ id: 3, method: 'Runtime.addBinding', params: { name: '__CHROME_DEVTOOLS_FRONTEND_BINDING__' } }));
    await waitFor((m) => m.id === 3);
    assert.deepEqual(addedBindings, ['__CHROME_DEVTOOLS_FRONTEND_BINDING__']);

    server.emitBindingCalled('windows', '__CHROME_DEVTOOLS_FRONTEND_BINDING__', '{"domain":"rozenite","message":{"hi":1}}');
    const bindEv = await waitFor((m) => m.method === 'Runtime.bindingCalled');
    assert.equal(bindEv.params.name, '__CHROME_DEVTOOLS_FRONTEND_BINDING__');
    assert.match(bindEv.params.payload, /"domain":"rozenite"/);

    // Debugger.enable + getScriptSource
    ws.send(JSON.stringify({ id: 4, method: 'Debugger.enable' }));
    const scriptEv = await waitFor((m) => m.method === 'Debugger.scriptParsed' && m.params.url === 'src/App.tsx');
    ws.send(JSON.stringify({ id: 5, method: 'Debugger.getScriptSource', params: { scriptId: scriptEv.params.scriptId } }));
    const srcRes = await waitFor((m) => m.id === 5);
    assert.match(srcRes.result.scriptSource, /export function App/);

    // Source-mapped exceptionThrown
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
    assert.equal(excEv.params.exceptionDetails.stackTrace.callFrames[0].url, 'src/App.tsx');
    assert.equal(excEv.params.exceptionDetails.stackTrace.callFrames[0].lineNumber, 4);

    ws.close();
  });
});

describe('chrome-launcher & dev-native-bridge', () => {
  test('chrome-launcher validates local URLs and spawns Chrome with correct flags', () => {
    assert.equal(isSafeLaunchUrl('http://127.0.0.1:8097/rozenite/app?ws=ws%3A%2F%2F127.0.0.1%3A8097%2F&appId=web'), true);
    assert.equal(isSafeLaunchUrl('devtools://devtools/bundled/inspector.html?ws=127.0.0.1:8097/inspector/debug'), true);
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

    const r2 = launchChromeDevTools({ url: 'http://127.0.0.1:8097/rozenite/app', mode: 'devtools-app' }, deps);
    assert.equal(r2.launched, true);
    assert.deepEqual(spawned[1].args, ['--app=http://127.0.0.1:8097/rozenite/app']);
  });

  test('dev-native-bridge parses control events and round-trips CDP evaluate over DevControlServer', async () => {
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
    onTestFinished(() => bridge.dispose());

    // Fake native host connects over TCP, says hello, and answers js frames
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

    // Wait for host registration
    for (let i = 0; i < 40 && !control.host('windows'); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const reply = await bridge.adapter.evaluate!('33 * 3');
    assert.equal(reply.result?.value, 99);

    await bridge.showErrorOverlay({
      kind: 'build',
      title: 'Syntax error',
      message: 'Unexpected token',
      target: 'windows',
      timestamp: Date.now(),
      frames: [],
      codeFrame: null,
    });
    assert.ok(receivedScripts.some((s) => s.includes('__bakeDevOverlay.show(')));
  });
});
