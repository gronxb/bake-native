import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { executeCdpCommand } from '../cli/cdp.ts';
import {
  correlateNetworkEvents,
  extractConsoleRecords,
  summarizeCpuProfile,
  summarizeHeapSnapshot,
} from '../src/devtools/cdp-client.ts';
import { createDevToolsServer } from '../src/devtools/cdp-server.ts';
import { buildCpuProfile } from '../src/devtools/cpu-profile.ts';
import {
  DEVTOOLS_DISCOVERY_REL,
  findLiveDevToolsDiscovery,
  resolveDevToolsBaseUrl,
} from '../src/devtools/discovery.ts';
import { buildV8HeapSnapshot } from '../src/devtools/heap-snapshot.ts';

describe('bake cdp pure aggregators & discovery', () => {
  test('correlateNetworkEvents merges request/response/finish/fail events by requestId', () => {
    const out = correlateNetworkEvents([
      {
        method: 'Network.requestWillBeSent',
        params: {
          requestId: 'r1',
          request: { url: 'https://api.test/users', method: 'POST', headers: { 'x-a': '1' }, postData: '{"a":1}' },
          timestamp: 10.0,
          wallTime: 1700000000,
        },
      },
      {
        method: 'Network.responseReceived',
        params: {
          requestId: 'r1',
          response: { url: 'https://api.test/users', status: 201, statusText: 'Created', mimeType: 'application/json', headers: { 'content-type': 'application/json' } },
        },
      },
      {
        method: 'Network.loadingFinished',
        params: { requestId: 'r1', timestamp: 10.25, encodedDataLength: 42 },
      },
      {
        method: 'Network.requestWillBeSent',
        params: {
          requestId: 'r2',
          request: { url: 'https://api.test/offline', method: 'GET', headers: {} },
          timestamp: 11.0,
        },
      },
      {
        method: 'Network.loadingFailed',
        params: { requestId: 'r2', timestamp: 11.5, errorText: 'ECONNREFUSED' },
      },
    ]);
    assert.equal(out.length, 2);
    assert.equal(out[0].state, 'finished');
    assert.equal(out[0].status, 201);
    assert.equal(out[0].durationMs, 250);
    assert.equal(out[0].encodedDataLength, 42);
    assert.equal(out[1].state, 'failed');
    assert.equal(out[1].errorText, 'ECONNREFUSED');
    assert.equal(out[1].durationMs, 500);
  });

  test('extractConsoleRecords, summarizeHeapSnapshot, and summarizeCpuProfile summarize payloads cleanly', () => {
    const logs = extractConsoleRecords([
      {
        method: 'Runtime.consoleAPICalled',
        params: { type: 'warn', args: [{ type: 'string', value: 'hello' }, { type: 'number', value: 42 }], timestamp: 100 },
      },
      {
        method: 'Runtime.exceptionThrown',
        params: { exceptionDetails: { text: 'Uncaught Boom' }, timestamp: 200 },
      },
    ]);
    assert.equal(logs.length, 2);
    assert.equal(logs[0].text, 'hello 42');
    assert.equal(logs[1].kind, 'exception');
    assert.equal(logs[1].text, 'Uncaught Boom');

    const snap = buildV8HeapSnapshot({
      nodes: [
        { id: 1, type: 'object', name: 'globalThis', selfSize: 64 },
        { id: 2, type: 'object', name: 'BigCache', selfSize: 8192 },
      ],
      edges: [{ from: 1, to: 2, type: 'property', nameOrIndex: 'cache' }],
    });
    const heapSummary = summarizeHeapSnapshot(snap);
    assert.equal(heapSummary.nodeCount, 3);
    assert.equal(heapSummary.topConstructors[0].name, 'BigCache');
    assert.equal(heapSummary.topConstructors[0].selfSize, 8192);

    const cpu = buildCpuProfile({
      startTimeUs: 0,
      endTimeUs: 10_000,
      samples: [
        { timestampUs: 5000, frames: [{ functionName: 'hotLoop', url: 'bakenative://app/src/App.tsx', lineNumber: 10, columnNumber: 0 }] },
      ],
    });
    const cpuSummary = summarizeCpuProfile(cpu);
    assert.equal(cpuSummary.durationMs, 10);
    assert.ok(cpuSummary.topFunctions.some((f) => f.functionName === 'hotLoop'));
  });

  test('resolveDevToolsBaseUrl enforces loopback URLs and follows flag -> env -> discovery -> default precedence', () => {
    assert.throws(() => resolveDevToolsBaseUrl({ url: 'https://evil.example' }), /loopback/);
    assert.throws(() => resolveDevToolsBaseUrl({ port: 99999 }), /between 1 and 65535/);
    assert.deepEqual(resolveDevToolsBaseUrl({ port: 9001, env: {} }), {
      baseUrl: 'http://127.0.0.1:9001',
      source: 'flag',
    });
    assert.deepEqual(resolveDevToolsBaseUrl({ env: { BAKE_DEVTOOLS_PORT: '9002' } }), {
      baseUrl: 'http://127.0.0.1:9002',
      source: 'env',
    });
  });
});

describe('bake cdp end-to-end CLI commands', () => {
  test('auto-discovers running DevTools server and exposes all app state (status, network, console, errors, eval, props, scripts, memory, profile, reload, send)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-cdp-cli-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'src', 'nested'), { recursive: true });
    writeFileSync(join(root, 'src', 'App.tsx'), 'export const answer = 42;\n');

    let reloads = 0;
    let gcCalls = 0;
    const server = await createDevToolsServer({
      projectRoot: root,
      port: 0,
      targets: ['ios'],
      onReloadRequest: () => {
        reloads++;
      },
    });
    onTestFinished(() => server.close());

    // Discovery file written at .bake/devtools.json and found from nested subdirectory
    const discoveryPath = join(root, DEVTOOLS_DISCOVERY_REL);
    assert.equal(existsSync(discoveryPath), true);
    const found = findLiveDevToolsDiscovery(join(root, 'src', 'nested'));
    assert.equal(found?.port, server.port);

    server.registerTarget({
      id: 'ios',
      title: 'BakeNative (ios)',
      platform: 'ios',
      async evaluate(expr, returnByValue) {
        if (expr === 'globalThis.__APP_STATE__') {
          return returnByValue
            ? { result: { type: 'object', value: { screen: 'Home', count: 3 } } }
            : { result: { type: 'object', objectId: 'obj-1', className: 'Object', description: 'Object' } };
        }
        return { result: { type: 'string', value: `eval:${expr}` } };
      },
      async getProperties(objectId) {
        if (objectId === 'obj-1') {
          return [{ name: 'screen', value: { type: 'string', value: 'Home' } }];
        }
        return [];
      },
      listScripts() {
        return [{ scriptId: 'src/App.tsx', url: 'bakenative://app/src/App.tsx', absPath: join(root, 'src', 'App.tsx') }];
      },
      async getHeapUsage() {
        return { usedSize: 1024, totalSize: 4096 };
      },
      async collectGarbage() {
        gcCalls++;
      },
      async takeHeapSnapshot() {
        return {
          nodes: [
            { id: 1, type: 'object', name: 'globalThis', selfSize: 64 },
            { id: 2, type: 'object', name: 'AppState', selfSize: 2048 },
          ],
          edges: [{ from: 1, to: 2, type: 'property', nameOrIndex: 'state' }],
        };
      },
      async stopHeapSampling() {
        return [{ name: 'AppState', selfSize: 2048 }];
      },
      async stopProfiler() {
        return {
          startTimeUs: 1000,
          endTimeUs: 5000,
          samples: [{ timestampUs: 3000, frames: [{ functionName: 'renderHome', url: 'bakenative://app/src/App.tsx', lineNumber: 0, columnNumber: 0 }] }],
        };
      },
    });

    // Seed console, exception, and network traffic
    server.emitConsole('ios', 'log', [{ type: 'string', value: 'boot complete' }]);
    server.emitConsole('ios', 'warn', [{ type: 'string', value: 'slow render' }]);
    server.emitException('ios', {
      kind: 'runtime',
      title: 'TypeError: boom',
      message: 'boom',
      target: 'ios',
      timestamp: Date.now(),
      frames: [{ functionName: 'App', file: 'src/App.tsx', line: 1, column: 1, isApp: true, symbolicated: true }],
      codeFrame: null,
    });
    server.emitNetworkEvent('ios', {
      phase: 'request',
      requestId: 'req-ok',
      url: 'https://api.example.com/v1/todos',
      method: 'GET',
      requestHeaders: { Accept: 'application/json' },
    });
    server.emitNetworkEvent('ios', {
      phase: 'response',
      requestId: 'req-ok',
      url: 'https://api.example.com/v1/todos',
      status: 200,
      statusText: 'OK',
      mimeType: 'application/json',
      responseBody: '{"todos":["buy milk"]}',
    });
    server.emitNetworkEvent('ios', {
      phase: 'request',
      requestId: 'req-err',
      url: 'https://api.example.com/v1/fail',
      method: 'POST',
    });
    server.emitNetworkEvent('ios', {
      phase: 'failed',
      requestId: 'req-err',
      url: 'https://api.example.com/v1/fail',
      errorText: 'Network timeout',
    });

    const base = { target: undefined, port: undefined, url: undefined, root: join(root, 'src', 'nested'), timeout: 5000 };

    // 1. targets
    const targetsOut = (await executeCdpCommand({ action: 'targets', ...base })) as any;
    assert.equal(targetsOut.source, 'discovery');
    assert.equal(targetsOut.targets[0].id, 'ios');

    // 2. status (combined app health snapshot)
    const statusOut = (await executeCdpCommand({ action: 'status', ...base })) as any;
    assert.equal(statusOut.target.id, 'ios');
    assert.equal(statusOut.heapUsage.usedSize, 1024);
    assert.equal(statusOut.network.total, 2);
    assert.equal(statusOut.network.failed, 1);
    assert.equal(statusOut.console.warnings, 1);
    assert.equal(statusOut.console.errors, 1);
    assert.equal(statusOut.scriptsCount, 1);
    assert.equal(statusOut.lastError.title, 'TypeError: boom');

    // 3. console (with level filter)
    const warnOut = (await executeCdpCommand({ action: 'console', level: 'warn', limit: undefined, ...base })) as any;
    assert.equal(warnOut.count, 1);
    assert.equal(warnOut.entries[0].text, 'slow render');

    // 4. network (all, --failed, and --id with response body)
    const failedNet = (await executeCdpCommand({
      action: 'network',
      id: undefined,
      body: false,
      failed: true,
      matchUrl: undefined,
      limit: undefined,
      ...base,
    })) as any;
    assert.equal(failedNet.count, 1);
    assert.equal(failedNet.requests[0].requestId, 'req-err');

    const okNet = (await executeCdpCommand({
      action: 'network',
      id: 'req-ok',
      body: false,
      failed: false,
      matchUrl: undefined,
      limit: undefined,
      ...base,
    })) as any;
    assert.equal(okNet.count, 1);
    assert.equal(okNet.requests[0].responseBody, '{"todos":["buy milk"]}');

    // 5. errors
    const errOut = (await executeCdpCommand({ action: 'errors', ...base })) as any;
    assert.equal(errOut.lastError.message, 'boom');
    assert.equal(errOut.exceptions.length, 1);

    // 6. eval (by value & --object) + props
    const evalVal = (await executeCdpCommand({ action: 'eval', expression: 'globalThis.__APP_STATE__', asObject: false, ...base })) as any;
    assert.deepEqual(evalVal.result.value, { screen: 'Home', count: 3 });

    const evalObj = (await executeCdpCommand({ action: 'eval', expression: 'globalThis.__APP_STATE__', asObject: true, ...base })) as any;
    assert.equal(evalObj.result.objectId, 'obj-1');

    const propsOut = (await executeCdpCommand({ action: 'props', objectId: 'obj-1', all: false, ...base })) as any;
    assert.equal(propsOut.result[0].name, 'screen');

    // 7. scripts (list & source)
    const scriptsList = (await executeCdpCommand({ action: 'scripts', scriptId: undefined, ...base })) as any;
    assert.equal(scriptsList.scripts[0].scriptId, 'src/App.tsx');

    const scriptSrc = (await executeCdpCommand({ action: 'scripts', scriptId: 'src/App.tsx', ...base })) as any;
    assert.match(scriptSrc.scriptSource, /answer = 42/);

    // 8. memory (gc + snapshot + file output + sampling)
    const snapFile = join(root, 'out.heapsnapshot');
    const memOut = (await executeCdpCommand({
      action: 'memory',
      gc: true,
      snapshot: true,
      sample: 50,
      out: snapFile,
      ...base,
    })) as any;
    assert.equal(gcCalls, 1);
    assert.equal(memOut.snapshot.topConstructors[0].name, 'AppState');
    assert.equal(existsSync(snapFile), true);
    assert.match(readFileSync(snapFile, 'utf8'), /AppState/);
    assert.equal(memOut.sampling.head.children[0].callFrame.functionName, 'AppState');

    // 9. profile (duration + file output)
    const profFile = join(root, 'out.cpuprofile');
    const profOut = (await executeCdpCommand({ action: 'profile', duration: 50, out: profFile, ...base })) as any;
    assert.ok(profOut.summary.topFunctions.some((f: any) => f.functionName === 'renderHome'));
    assert.equal(existsSync(profFile), true);

    // 10. reload
    const reloadOut = (await executeCdpCommand({ action: 'reload', ...base })) as any;
    assert.equal(reloadOut.ok, true);
    assert.equal(reloads, 1);

    // 11. send (raw arbitrary CDP method)
    const rawOut = (await executeCdpCommand({ action: 'send', method: 'Runtime.getHeapUsage', params: undefined, ...base })) as any;
    assert.deepEqual(rawOut.result, { usedSize: 1024, totalSize: 4096 });

    // Discovery file is removed cleanly on close()
    await server.close();
    assert.equal(existsSync(discoveryPath), false);
  });
});
