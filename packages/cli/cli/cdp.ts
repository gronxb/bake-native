// `bake cdp <subcommand>`: CLI bridge to BakeNative's Chrome DevTools Protocol (CDP) server.
// Gives AI agents and scripts full JSON access to live app state:
//   targets | status | console | network | errors | eval | props | scripts | memory | profile | reload | send
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, integer, json, string } from '@optique/core/valueparser';
import {
  connectCdpClient,
  correlateNetworkEvents,
  extractConsoleRecords,
  fetchDevToolsTargets,
  fetchDevToolsVersion,
  fetchLastDevError,
  pickDevToolsTarget,
  summarizeCpuProfile,
  summarizeHeapSnapshot,
} from '../src/devtools/cdp-client.ts';
import type { CdpCpuProfile } from '../src/devtools/cpu-profile.ts';
import { resolveDevToolsBaseUrl } from '../src/devtools/discovery.ts';

const commonOpts = {
  target: optional(
    option('-t', '--target', string({ metavar: 'TARGET' }), {
      description: message`Target id or platform (web, ios, android, mac, windows).`,
    }),
  ),
  port: optional(
    option('--port', integer({ min: 1, max: 65535, metavar: 'PORT' }), {
      description: message`DevTools CDP server port (auto-discovered from .bake/devtools.json or 8097).`,
    }),
  ),
  url: optional(
    option('--url', string({ metavar: 'URL' }), {
      description: message`Loopback DevTools server URL (e.g. http://127.0.0.1:8097).`,
    }),
  ),
  root: withDefault(
    option('--root', string({ metavar: 'DIR' }), {
      description: message`App root directory used to locate .bake/devtools.json.`,
    }),
    '.',
  ),
  timeout: withDefault(
    option('--timeout', integer({ min: 100, max: 120000, metavar: 'MS' }), {
      description: message`CDP request timeout in milliseconds.`,
    }),
    8000,
  ),
};

export const cdpParser = or(
  command(
    'targets',
    object({
      action: constant('targets'),
      ...commonOpts,
    }),
    { brief: message`List active CDP targets and protocol metadata.` },
  ),
  command(
    'status',
    object({
      action: constant('status'),
      ...commonOpts,
    }),
    { brief: message`Read a combined JSON snapshot of app health (target, network, console, errors, heap, scripts).` },
  ),
  command(
    'console',
    object({
      action: constant('console'),
      level: optional(
        option('--level', choice(['log', 'info', 'warn', 'warning', 'error', 'debug']), {
          description: message`Filter console messages by level.`,
        }),
      ),
      limit: optional(
        option('--limit', integer({ min: 1, max: 1000, metavar: 'N' }), {
          description: message`Return only the most recent N console entries.`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`Read buffered console logs and uncaught exceptions.` },
  ),
  command(
    'network',
    object({
      action: constant('network'),
      id: optional(
        option('--id', string({ metavar: 'REQUEST_ID' }), {
          description: message`Inspect one request by requestId (automatically fetches responseBody).`,
        }),
      ),
      body: withDefault(
        flag('--body', {
          description: message`Include response bodies via Network.getResponseBody.`,
        }),
        false,
      ),
      failed: withDefault(
        flag('--failed', {
          description: message`Show only failed requests or HTTP status >= 400.`,
        }),
        false,
      ),
      matchUrl: optional(
        option('--match', string({ metavar: 'SUBSTR' }), {
          description: message`Filter requests whose URL contains SUBSTR.`,
        }),
      ),
      limit: optional(
        option('--limit', integer({ min: 1, max: 1000, metavar: 'N' }), {
          description: message`Return only the most recent N network requests.`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`Read live network requests, responses, headers, status, timing, and bodies.` },
  ),
  command(
    'errors',
    object({
      action: constant('errors'),
      ...commonOpts,
    }),
    { brief: message`Read the latest symbolicated error and Runtime.exceptionThrown records.` },
  ),
  command(
    'eval',
    object({
      action: constant('eval'),
      expression: argument(string({ metavar: 'EXPR' }), {
        description: message`JavaScript expression to evaluate in the live target runtime.`,
      }),
      asObject: withDefault(
        flag('--object', {
          description: message`Return a remote object handle (objectId + preview) instead of by-value JSON.`,
        }),
        false,
      ),
      ...commonOpts,
    }),
    { brief: message`Evaluate a JavaScript expression in the live target runtime.` },
  ),
  command(
    'props',
    object({
      action: constant('props'),
      objectId: argument(string({ metavar: 'OBJECT_ID' }), {
        description: message`Remote objectId returned by \`bake cdp eval --object\`.`,
      }),
      all: withDefault(
        flag('--all', {
          description: message`Include inherited prototype properties (default: own properties only).`,
        }),
        false,
      ),
      ...commonOpts,
    }),
    { brief: message`Inspect properties of a remote object handle (Runtime.getProperties).` },
  ),
  command(
    'scripts',
    object({
      action: constant('scripts'),
      scriptId: optional(
        argument(string({ metavar: 'SCRIPT_ID' }), {
          description: message`Script id to read source code for (Debugger.getScriptSource).`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`List parsed app scripts or fetch the source of a specific scriptId.` },
  ),
  command(
    'memory',
    object({
      action: constant('memory'),
      gc: withDefault(flag('--gc', { description: message`Trigger garbage collection before reading heap usage.` }), false),
      snapshot: withDefault(
        flag('--snapshot', { description: message`Capture a V8 heap snapshot and return constructor summary.` }),
        false,
      ),
      sample: optional(
        option('--sample', integer({ min: 50, max: 60000, metavar: 'MS' }), {
          description: message`Run allocation sampling for MS milliseconds.`,
        }),
      ),
      out: optional(
        option('--out', string({ metavar: 'PATH' }), {
          description: message`Write raw .heapsnapshot or sampling JSON to PATH.`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`Read live heap usage, trigger GC, take heap snapshots, or sample allocations.` },
  ),
  command(
    'profile',
    object({
      action: constant('profile'),
      duration: withDefault(
        option('--duration', integer({ min: 50, max: 60000, metavar: 'MS' }), {
          description: message`Profiling duration in milliseconds (default: 1000).`,
        }),
        1000,
      ),
      out: optional(
        option('--out', string({ metavar: 'PATH' }), {
          description: message`Write raw V8 .cpuprofile JSON to PATH.`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`Record a V8 CPU profile (Profiler.start/stop) and summarize hot functions.` },
  ),
  command(
    'reload',
    object({
      action: constant('reload'),
      ...commonOpts,
    }),
    { brief: message`Trigger a full reload across connected dev targets.` },
  ),
  command(
    'send',
    object({
      action: constant('send'),
      method: argument(string({ metavar: 'METHOD' }), {
        description: message`Raw CDP method name (e.g. Runtime.getHeapUsage, Network.getResponseBody).`,
      }),
      params: optional(
        option('--params', json(), {
          description: message`JSON object of CDP method parameters.`,
        }),
      ),
      ...commonOpts,
    }),
    { brief: message`Send any raw Chrome DevTools Protocol JSON-RPC method to the active target.` },
  ),
);

export type CdpCommandInput = InferValue<typeof cdpParser>;

export async function executeCdpCommand(input: CdpCommandInput): Promise<unknown> {
  const { baseUrl, source } = resolveDevToolsBaseUrl({
    url: input.url,
    port: input.port,
    root: resolve(input.root),
  });

  if (input.action === 'reload') {
    const res = await fetch(`${baseUrl}/__bake/reload`, {
      method: 'POST',
      signal: AbortSignal.timeout(input.timeout),
    });
    if (!res.ok) throw new Error(`reload failed with HTTP ${res.status}`);
    return { ok: true, baseUrl, source };
  }

  const targets = await fetchDevToolsTargets(baseUrl, input.timeout);
  if (input.action === 'targets') {
    const version = await fetchDevToolsVersion(baseUrl, input.timeout).catch(() => ({}));
    return { baseUrl, source, version, targets };
  }

  const target = pickDevToolsTarget(targets, input.target);
  const client = await connectCdpClient(target.webSocketDebuggerUrl, { timeoutMs: input.timeout });
  try {
    switch (input.action) {
      case 'status': {
        await client.send('Runtime.enable');
        await client.send('Network.enable');
        await client.send('Debugger.enable');
        await client.drain(60);
        const [heapUsage, lastError] = await Promise.all([
          client.send('Runtime.getHeapUsage').catch(() => null),
          fetchLastDevError(baseUrl, input.timeout),
        ]);
        const consoleRecords = extractConsoleRecords(client.events);
        const networkRequests = correlateNetworkEvents(client.events);
        const scripts = client.events.filter((e) => e.method === 'Debugger.scriptParsed');
        return {
          baseUrl,
          source,
          target: {
            id: target.id,
            title: target.title,
            platform: target.metadata?.platform,
            runtime: target.metadata?.runtime,
            plugins: target.metadata?.plugins ?? [],
            devtoolsFrontendUrl: target.devtoolsFrontendUrl,
          },
          heapUsage,
          lastError,
          console: {
            total: consoleRecords.length,
            errors: consoleRecords.filter((r) => r.level === 'error' || r.kind === 'exception').length,
            warnings: consoleRecords.filter((r) => r.level === 'warning' || r.level === 'warn').length,
            recent: consoleRecords.slice(-10),
          },
          network: {
            total: networkRequests.length,
            pending: networkRequests.filter((r) => r.state === 'pending').length,
            failed: networkRequests.filter((r) => r.state === 'failed' || (r.status !== undefined && r.status >= 400))
              .length,
            recent: networkRequests.slice(-10),
          },
          scriptsCount: scripts.length,
        };
      }
      case 'console': {
        await client.send('Runtime.enable');
        await client.drain(60);
        let records = extractConsoleRecords(client.events);
        if (input.level) {
          const want = input.level === 'warn' ? 'warning' : input.level;
          records = records.filter((r) => (r.level === 'warn' ? 'warning' : r.level) === want);
        }
        if (input.limit) records = records.slice(-input.limit);
        return { target: target.id, count: records.length, entries: records };
      }
      case 'network': {
        await client.send('Network.enable');
        await client.drain(60);
        let requests = correlateNetworkEvents(client.events);
        if (input.id) {
          requests = requests.filter((r) => r.requestId === input.id);
        }
        if (input.failed) {
          requests = requests.filter((r) => r.state === 'failed' || (r.status !== undefined && r.status >= 400));
        }
        if (input.matchUrl) {
          const needle = input.matchUrl.toLowerCase();
          requests = requests.filter((r) => r.url.toLowerCase().includes(needle));
        }
        if (input.limit) requests = requests.slice(-input.limit);
        if (input.body || input.id) {
          for (const req of requests) {
            if (req.state === 'failed') continue;
            try {
              const res = await client.send<{ body?: string; base64Encoded?: boolean }>('Network.getResponseBody', {
                requestId: req.requestId,
              });
              req.responseBody = res.body;
              req.base64Encoded = res.base64Encoded;
            } catch {}
          }
        }
        return { target: target.id, count: requests.length, requests };
      }
      case 'errors': {
        await client.send('Runtime.enable');
        await client.drain(60);
        const lastError = await fetchLastDevError(baseUrl, input.timeout);
        const exceptions = extractConsoleRecords(client.events).filter((r) => r.kind === 'exception');
        return { target: target.id, lastError, exceptions };
      }
      case 'eval': {
        const res = await client.send('Runtime.evaluate', {
          expression: input.expression,
          returnByValue: !input.asObject,
        });
        return { target: target.id, ...res };
      }
      case 'props': {
        const res = await client.send('Runtime.getProperties', {
          objectId: input.objectId,
          ownProperties: !input.all,
        });
        return { target: target.id, ...res };
      }
      case 'scripts': {
        await client.send('Debugger.enable');
        await client.drain(60);
        if (input.scriptId) {
          const res = await client.send('Debugger.getScriptSource', { scriptId: input.scriptId });
          return { target: target.id, scriptId: input.scriptId, ...res };
        }
        const scripts = client.events
          .filter((e) => e.method === 'Debugger.scriptParsed')
          .map((e) => ({
            scriptId: e.params.scriptId,
            url: e.params.url,
          }));
        return { target: target.id, count: scripts.length, scripts };
      }
      case 'memory': {
        if (input.gc) {
          await client.send('HeapProfiler.collectGarbage');
        }
        const heapUsage = await client.send('Runtime.getHeapUsage');
        const out: Record<string, unknown> = { target: target.id, heapUsage };
        if (input.snapshot) {
          const chunks: string[] = [];
          const off = client.onEvent((ev) => {
            if (ev.method === 'HeapProfiler.addHeapSnapshotChunk' && typeof ev.params.chunk === 'string') {
              chunks.push(ev.params.chunk);
            }
          });
          try {
            await client.send('HeapProfiler.takeHeapSnapshot', { reportProgress: true });
          } finally {
            off();
          }
          const raw = chunks.join('');
          out.snapshot = summarizeHeapSnapshot(raw);
          if (input.out) {
            const dest = resolve(input.out);
            writeFileSync(dest, raw, 'utf8');
            out.snapshotFile = dest;
          }
        }
        if (input.sample !== undefined) {
          await client.send('HeapProfiler.startSampling');
          await new Promise((r) => setTimeout(r, input.sample));
          const sampled = await client.send('HeapProfiler.stopSampling');
          out.sampling = sampled.profile;
          if (input.out && !input.snapshot) {
            const dest = resolve(input.out);
            writeFileSync(dest, JSON.stringify(sampled.profile, null, 2), 'utf8');
            out.samplingFile = dest;
          }
        }
        return out;
      }
      case 'profile': {
        await client.send('Profiler.enable');
        await client.send('Profiler.start');
        await new Promise((r) => setTimeout(r, input.duration));
        const stopped = await client.send<{ profile: CdpCpuProfile }>('Profiler.stop');
        const profile = stopped.profile;
        const summary = summarizeCpuProfile(profile);
        const result: Record<string, unknown> = { target: target.id, summary };
        if (input.out) {
          const dest = resolve(input.out);
          writeFileSync(dest, JSON.stringify(profile), 'utf8');
          result.profileFile = dest;
        }
        return result;
      }
      case 'send': {
        const params =
          input.params && typeof input.params === 'object' && !Array.isArray(input.params)
            ? (input.params as Record<string, unknown>)
            : {};
        const result = await client.send(input.method, params);
        return { target: target.id, method: input.method, result };
      }
    }
  } finally {
    client.close();
  }
}

export async function cdpCommand(input: CdpCommandInput): Promise<number> {
  try {
    const output = await executeCdpCommand(input);
    console.log(JSON.stringify(output, null, 2));
    return 0;
  } catch (err: any) {
    console.error(`bake cdp: ${err?.message ?? String(err)}`);
    return 1;
  }
}
