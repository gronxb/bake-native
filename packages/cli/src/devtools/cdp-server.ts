// Chrome DevTools Protocol (CDP) HTTP/WebSocket server for `bake dev`.
//
// Exposes:
//   - GET  /json, /json/list      Standard Chrome DevTools target descriptors
//   - GET  /json/version          Protocol version metadata
//   - GET  /devtools/*            Zero-dependency Chromium DevTools frontend (@bake-native/debugger-frontend)
//   - POST /__bake/reload         Triggers a full reload across active targets
//   - WS   /inspector/debug/<id>  CDP JSON-RPC 2.0 session (Runtime, Debugger, Network, Log, Profiler, HeapProfiler)
//   - BakePlugin.configureDevTools() extensions (vendor-neutral middleware, embedder scripts, dev preambles)
import {
  buildDevToolsHttpUrl,
  createDebuggerFrontendHandler,
  ensureFrontendDir,
  resolveFrontendDir,
} from '@bake-native/debugger-frontend';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { COMPAT } from '../compat.ts';
import type { BakeTarget } from '../config.ts';
import type { DevErrorPayload } from '../dev-symbolicate.ts';
import {
  type BakePlugin,
  type BakePluginLogger,
  createDevToolsPluginRegistry,
  resolvePlugins,
} from '../plugin.ts';
import { buildCpuProfile, type RawCpuRecording } from './cpu-profile.ts';
import { removeDevToolsDiscovery, writeDevToolsDiscovery } from './discovery.ts';
import {
  buildSamplingHeapProfile,
  buildV8HeapSnapshot,
  type RawHeapGraph,
  type RawHeapSample,
} from './heap-snapshot.ts';
import { acceptWebSocketUpgrade, isAllowedDevToolsOrigin, type WsConnection } from './ws-server.ts';

export interface CdpRemoteObject {
  type: string;
  subtype?: string;
  className?: string;
  value?: unknown;
  unserializableValue?: string;
  description?: string;
  objectId?: string;
  preview?: unknown;
}

export interface CdpEvalReply {
  result?: CdpRemoteObject;
  exceptionDetails?: {
    text: string;
    name?: string;
    stack?: string;
  };
}

export interface CdpNetworkEvent {
  phase: 'request' | 'response' | 'failed';
  requestId: string;
  url: string;
  method?: string;
  requestHeaders?: Record<string, string>;
  postData?: string;
  status?: number;
  statusText?: string;
  responseHeaders?: Record<string, string>;
  mimeType?: string;
  encodedDataLength?: number;
  responseBody?: string;
  durationMs?: number;
  errorText?: string;
  timestamp?: number;
}

export interface DevToolsScriptInfo {
  scriptId: string;
  url: string;
  absPath?: string;
  source?: string;
}

/** Per-target runtime adapter wired by `dev.ts` (one per active target: web, windows, mac, ios, android). */
export interface DevToolsTargetAdapter {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly platform: string;
  /** Evaluate a JS expression in the live target runtime. */
  evaluate?(expression: string, returnByValue?: boolean): Promise<CdpEvalReply>;
  /** Inspect properties of a remote object handle. */
  getProperties?(objectId: string, ownProperties?: boolean): Promise<unknown[]>;
  /** Invoke a function on a remote object handle. */
  callFunctionOn?(
    objectId: string | undefined,
    functionDeclaration: string,
    args?: unknown[],
    returnByValue?: boolean,
  ): Promise<CdpEvalReply>;
  /** Release a remote object handle. */
  releaseObject?(objectId: string): void;
  /** Register a CDP Runtime binding on the target runtime. */
  addBinding?(name: string): void;
  /** Enumerate app source files for Debugger.scriptParsed / getScriptSource. */
  listScripts?(): DevToolsScriptInfo[];
  /** Query live JS heap usage (Runtime.getHeapUsage). */
  getHeapUsage?(): Promise<{ usedSize: number; totalSize: number }>;
  /** Trigger garbage collection (HeapProfiler.collectGarbage). */
  collectGarbage?(): Promise<void>;
  /** Capture a live object graph for V8 .heapsnapshot generation (HeapProfiler.takeHeapSnapshot). */
  takeHeapSnapshot?(): Promise<RawHeapGraph>;
  /** Start allocation sampling (HeapProfiler.startSampling). */
  startHeapSampling?(): void;
  /** Stop allocation sampling and return constructor allocation samples. */
  stopHeapSampling?(): Promise<RawHeapSample[]>;
  /** Start CPU profiling (Profiler.start). */
  startProfiler?(intervalUs?: number): void;
  /** Stop CPU profiling and return raw timestamped samples (Profiler.stop). */
  stopProfiler?(): Promise<RawCpuRecording>;
}

interface ClientSession {
  ws: WsConnection;
  targetId: string;
  runtimeEnabled: boolean;
  debuggerEnabled: boolean;
  networkEnabled: boolean;
  logEnabled: boolean;
  profilerEnabled: boolean;
  heapProfilerEnabled: boolean;
  samplingIntervalUs: number;
  profilerFallbackStartUs: number;
  announcedScripts: Set<string>;
}

export interface DevToolsServerOptions {
  projectRoot: string;
  port?: number;
  portExplicit?: boolean;
  targets?: readonly BakeTarget[];
  /** Optional `BakePlugin` instances from `bake.config.ts` (`plugins: [...]`). */
  plugins?: readonly BakePlugin[];
  /** Override the Chromium DevTools frontend static asset directory (tests / custom builds). */
  debuggerFrontendDir?: string | null;
  onReloadRequest?: () => void | Promise<void>;
}

export interface DevToolsServer {
  readonly port: number;
  readonly host: string;
  readonly baseUrl: string;
  readonly pluginNames: readonly string[];
  /** Whether the local HTTP Chromium DevTools frontend assets are currently ready to serve. */
  hasFrontend(): boolean;
  /** Ensure Chromium DevTools frontend assets exist locally (hydrating on demand if needed). */
  ensureFrontend(): Promise<string | null>;
  /** Build the HTTP Chrome DevTools URL (or `devtools://` fallback) for `targetId`. */
  devtoolsFrontendUrl(targetId?: string): string;
  /** Build the raw Chrome `devtools://` protocol URL for `targetId`. */
  chromeDevtoolsProtocolUrl(targetId?: string): string;
  /** Build the CDP WebSocket URL for `targetId`. */
  wsDebuggerUrl(targetId?: string): string;
  /** Combined dev-only native runtime preamble contributed by active `BakePlugin`s. */
  nativeDevPreamble(): string;
  /** Combined dev-only web runtime preamble contributed by active `BakePlugin`s. */
  webDevPreamble(): string;
  /** Dev-only module ID patterns contributed by active `BakePlugin`s. */
  devOnlyModulePatterns(): readonly RegExp[];
  registerTarget(adapter: DevToolsTargetAdapter): void;
  unregisterTarget(targetId: string): void;
  listTargetDescriptors(): CdpTargetDescriptor[];
  emitConsole(targetId: string, level: string, args: CdpRemoteObject[], timestamp?: number): void;
  emitException(targetId: string, payload: DevErrorPayload): void;
  getLastError(): DevErrorPayload | null;
  clearLastError(): void;
  emitBindingCalled(targetId: string, name: string, payload: string): void;
  emitNetworkEvent(targetId: string, event: CdpNetworkEvent): void;
  emitLogEntry(targetId: string, level: 'verbose' | 'info' | 'warning' | 'error', text: string): void;
  notifyScriptsUpdated(targetId: string, force?: boolean): void;
  /** Emit executionContextCleared + executionContextCreated when a target reloads its JS VM. */
  notifyTargetReloaded(targetId: string): void;
  close(): Promise<void>;
}

export interface CdpTargetDescriptor {
  id: string;
  title: string;
  description: string;
  type: 'node';
  url: string;
  webSocketDebuggerUrl: string;
  devtoolsFrontendUrl: string;
  devtoolsFrontendUrlCompat: string;
  metadata: {
    platform: string;
    runtime: string;
    plugins: string[];
  };
}

const DEFAULT_DEVTOOLS_PORT = 8097;
const MAX_BUFFERED_EVENTS = 50;
const MAX_BUFFERED_NETWORK_EVENTS = 200;
const MAX_STORED_BODIES_PER_TARGET = 100;
const SNAPSHOT_CHUNK_SIZE = 65536;

/** Reject DNS-rebinding Host headers; only loopback hosts are allowed to access the DevTools server. */
export function isAllowedLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const trimmed = hostHeader.trim().toLowerCase();
  if (/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(trimmed)) return true;
  if (/^\[::1\](?::\d{1,5})?$/.test(trimmed)) return true;
  return false;
}

export async function createDevToolsServer(options: DevToolsServerOptions): Promise<DevToolsServer> {
  const host = '127.0.0.1';
  let port = options.port ?? DEFAULT_DEVTOOLS_PORT;

  const activePlugins = resolvePlugins(options.plugins, {
    command: 'dev',
    targets: options.targets ?? [],
  });
  const pluginRegistry = createDevToolsPluginRegistry({
    getBaseUrl: () => `http://${host}:${port}`,
    mountPath: '/devtools',
  });
  const activePluginNames: string[] = [];
  const defaultLogger: BakePluginLogger = {
    debug: () => {},
    info: (msg) => console.log(msg),
    warn: (msg) => console.warn(msg),
    error: (msg) => console.error(msg),
  };

  let frontendDir: string | null =
    options.debuggerFrontendDir !== undefined ? options.debuggerFrontendDir : resolveFrontendDir();
  const handleDebuggerFrontend = createDebuggerFrontendHandler({
    mountPath: '/devtools',
    defaultEntrypoint: 'js_app.html',
    getFrontendDir: () => frontendDir,
    embedderScript: () => pluginRegistry.renderEmbedderScript(),
  });
  const targets = new Map<string, DevToolsTargetAdapter>();
  const clients = new Set<ClientSession>();
  const bufferedEvents = new Map<string, string[]>();
  const bufferedNetworkEvents = new Map<string, string[]>();
  const responseBodiesByTarget = new Map<
    string,
    { map: Map<string, { body: string; base64Encoded: boolean }>; order: string[] }
  >();
  const breakpoints = new Map<string, { url?: string; lineNumber: number; columnNumber: number }>();
  let nextBreakpointId = 1;
  let nextExceptionId = 1;
  let lastError: DevErrorPayload | null = null;
  let nextExecutionContextId = 1;
  const executionContextByTarget = new Map<string, number>();
  const getExecutionContextId = (targetId: string) => {
    let ctxId = executionContextByTarget.get(targetId);
    if (ctxId === undefined) {
      ctxId = nextExecutionContextId++;
      executionContextByTarget.set(targetId, ctxId);
    }
    return ctxId;
  };

  const firstTargetId = () => targets.keys().next().value ?? 'default';

  const wsPathFor = (targetId: string) => `/inspector/debug/${encodeURIComponent(targetId)}`;

  const wsDebuggerUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    return `ws://${host}:${port}${wsPathFor(id)}`;
  };

  const chromeDevtoolsProtocolUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    return `devtools://devtools/bundled/inspector.html?experiments=true&v8only=true&ws=${host}:${port}${wsPathFor(id)}`;
  };

  const devtoolsFrontendUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    if (frontendDir) {
      return buildDevToolsHttpUrl({
        baseUrl: `http://${host}:${port}`,
        wsUrl: wsDebuggerUrl(id),
        entrypoint: 'js_app.html',
        mountPath: '/devtools',
      });
    }
    return chromeDevtoolsProtocolUrl(id);
  };

  const ensureFrontend = async (): Promise<string | null> => {
    if (frontendDir) return frontendDir;
    if (options.debuggerFrontendDir === null) return null;
    try {
      frontendDir = await ensureFrontendDir();
    } catch {
      frontendDir = null;
    }
    return frontendDir;
  };

  const listTargetDescriptors = (): CdpTargetDescriptor[] => {
    const out: CdpTargetDescriptor[] = [];
    for (const target of targets.values()) {
      const wsUrl = wsDebuggerUrl(target.id);
      const frontendUrl = devtoolsFrontendUrl(target.id);
      const protocolUrl = chromeDevtoolsProtocolUrl(target.id);
      out.push({
        id: target.id,
        title: target.title,
        description: target.description ?? `BakeNative ${target.platform} target`,
        type: 'node',
        url: `bakenative://${target.platform}/${target.id}`,
        webSocketDebuggerUrl: wsUrl,
        devtoolsFrontendUrl: frontendUrl,
        devtoolsFrontendUrlCompat: protocolUrl,
        metadata: {
          platform: target.platform,
          runtime: target.platform === 'web' ? 'browser' : 'hermes',
          plugins: [...activePluginNames],
        },
      });
    }
    return out;
  };

  const sendEvent = (client: ClientSession, method: string, params: Record<string, unknown>) => {
    if (client.ws.open) {
      client.ws.sendText(JSON.stringify({ method, params }));
    }
  };

  const recordAndBroadcast = (
    targetId: string,
    method: string,
    params: Record<string, unknown>,
    predicate: (client: ClientSession) => boolean,
    buffer: boolean | 'network' = true,
  ) => {
    const frame = JSON.stringify({ method, params });
    if (buffer === true) {
      const list = bufferedEvents.get(targetId) ?? [];
      list.push(frame);
      if (list.length > MAX_BUFFERED_EVENTS) list.shift();
      bufferedEvents.set(targetId, list);
    } else if (buffer === 'network') {
      const list = bufferedNetworkEvents.get(targetId) ?? [];
      list.push(frame);
      if (list.length > MAX_BUFFERED_NETWORK_EVENTS) list.shift();
      bufferedNetworkEvents.set(targetId, list);
    }
    for (const c of clients) {
      if (c.targetId === targetId && c.ws.open && predicate(c)) {
        c.ws.sendText(frame);
      }
    }
  };

  const storeResponseBody = (targetId: string, requestId: string, body: string, base64Encoded = false) => {
    let bucket = responseBodiesByTarget.get(targetId);
    if (!bucket) {
      bucket = { map: new Map(), order: [] };
      responseBodiesByTarget.set(targetId, bucket);
    }
    if (!bucket.map.has(requestId)) {
      bucket.order.push(requestId);
    }
    bucket.map.set(requestId, { body, base64Encoded });
    while (bucket.order.length > MAX_STORED_BODIES_PER_TARGET) {
      const oldest = bucket.order.shift();
      if (oldest) bucket.map.delete(oldest);
    }
  };

  const announceScripts = (client: ClientSession, force = false) => {
    const target = targets.get(client.targetId);
    if (!target?.listScripts) return;
    if (force) client.announcedScripts.clear();
    const ctxId = getExecutionContextId(client.targetId);
    for (const s of target.listScripts()) {
      if (client.announcedScripts.has(s.scriptId)) continue;
      client.announcedScripts.add(s.scriptId);
      sendEvent(client, 'Debugger.scriptParsed', {
        scriptId: s.scriptId,
        url: s.url,
        startLine: 0,
        startColumn: 0,
        endLine: 10000,
        endColumn: 0,
        executionContextId: ctxId,
        hash: `${s.scriptId}:${Date.now()}`,
      });
    }
  };

  const handleCdpRequest = async (client: ClientSession, rawText: string) => {
    let msg: any;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!msg || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;
    const { id, method, params = {} } = msg;
    const reply = (result: Record<string, unknown>) => {
      if (client.ws.open) client.ws.sendText(JSON.stringify({ id, result }));
    };
    const replyError = (code: number, message: string) => {
      if (client.ws.open) client.ws.sendText(JSON.stringify({ id, error: { code, message } }));
    };

    const target = targets.get(client.targetId);

    switch (method) {
      case 'Runtime.enable': {
        client.runtimeEnabled = true;
        reply({});
        const ctxId = getExecutionContextId(client.targetId);
        sendEvent(client, 'Runtime.executionContextCreated', {
          context: {
            id: ctxId,
            origin: `bakenative://${target?.platform ?? 'app'}`,
            name: target?.title ?? client.targetId,
            uniqueId: `bake-ctx-${client.targetId}-${ctxId}`,
            auxData: { isDefault: true, type: 'default' },
          },
        });
        for (const cached of bufferedEvents.get(client.targetId) ?? []) {
          if (client.ws.open) client.ws.sendText(cached);
        }
        return;
      }
      case 'Runtime.disable':
        client.runtimeEnabled = false;
        reply({});
        return;
      case 'Runtime.discardConsoleEntries':
        bufferedEvents.delete(client.targetId);
        reply({});
        return;
      case 'Runtime.runIfWaitingForDebugger':
      case 'Runtime.setAsyncCallStackDepth':
        reply({});
        return;
      case 'Runtime.addBinding': {
        const name = typeof params.name === 'string' ? params.name : '';
        if (name) target?.addBinding?.(name);
        reply({});
        return;
      }
      case 'Runtime.evaluate': {
        const expression = String(params.expression ?? '');
        if (!target?.evaluate) {
          reply({
            result: { type: 'undefined' },
            exceptionDetails: {
              exceptionId: nextExceptionId++,
              text: `Target "${client.targetId}" does not support live evaluation yet`,
              lineNumber: 0,
              columnNumber: 0,
            },
          });
          return;
        }
        try {
          const out = await target.evaluate(expression, Boolean(params.returnByValue));
          if (out.exceptionDetails) {
            reply({
              result: {
                type: 'object',
                subtype: 'error',
                className: out.exceptionDetails.name ?? 'Error',
                description: out.exceptionDetails.stack || out.exceptionDetails.text,
              },
              exceptionDetails: {
                exceptionId: nextExceptionId++,
                text: out.exceptionDetails.text,
                lineNumber: 0,
                columnNumber: 0,
                exception: {
                  type: 'object',
                  subtype: 'error',
                  className: out.exceptionDetails.name ?? 'Error',
                  description: out.exceptionDetails.stack || out.exceptionDetails.text,
                },
              },
            });
          } else {
            reply({ result: out.result ?? { type: 'undefined' } });
          }
        } catch (err: any) {
          replyError(-32000, String(err?.message ?? err));
        }
        return;
      }
      case 'Runtime.getProperties': {
        const objectId = String(params.objectId ?? '');
        if (!target?.getProperties || !objectId) {
          reply({ result: [] });
          return;
        }
        try {
          const props = await target.getProperties(objectId, params.ownProperties !== false);
          reply({ result: props });
        } catch {
          reply({ result: [] });
        }
        return;
      }
      case 'Runtime.callFunctionOn': {
        if (!target?.callFunctionOn) {
          reply({ result: { type: 'undefined' } });
          return;
        }
        try {
          const out = await target.callFunctionOn(
            typeof params.objectId === 'string' ? params.objectId : undefined,
            String(params.functionDeclaration ?? ''),
            Array.isArray(params.arguments) ? params.arguments : [],
            Boolean(params.returnByValue),
          );
          reply(out.exceptionDetails ? { result: { type: 'undefined' }, exceptionDetails: { exceptionId: nextExceptionId++, text: out.exceptionDetails.text, lineNumber: 0, columnNumber: 0 } } : { result: out.result ?? { type: 'undefined' } });
        } catch (err: any) {
          replyError(-32000, String(err?.message ?? err));
        }
        return;
      }
      case 'Runtime.releaseObject':
        if (typeof params.objectId === 'string') target?.releaseObject?.(params.objectId);
        reply({});
        return;
      case 'Runtime.compileScript':
        reply({});
        return;
      case 'Runtime.globalLexicalScopeNames':
        reply({ names: [] });
        return;
      case 'Runtime.getHeapUsage': {
        if (target?.getHeapUsage) {
          try {
            const usage = await target.getHeapUsage();
            reply({ usedSize: usage.usedSize, totalSize: usage.totalSize });
            return;
          } catch {}
        }
        const mem = process.memoryUsage();
        reply({ usedSize: mem.heapUsed, totalSize: mem.heapTotal });
        return;
      }
      case 'Debugger.enable': {
        client.debuggerEnabled = true;
        reply({ debuggerId: `bake-dbg-${client.targetId}` });
        announceScripts(client);
        return;
      }
      case 'Debugger.disable':
        client.debuggerEnabled = false;
        reply({});
        return;
      case 'Debugger.getScriptSource': {
        const scriptId = String(params.scriptId ?? '');
        const found = target?.listScripts?.().find((s) => s.scriptId === scriptId);
        if (!found) {
          replyError(-32000, `Script not found: ${scriptId}`);
          return;
        }
        let scriptSource = found.source ?? '';
        if (!scriptSource && found.absPath && existsSync(found.absPath)) {
          try {
            scriptSource = readFileSync(found.absPath, 'utf8');
          } catch {}
        }
        reply({ scriptSource });
        return;
      }
      case 'Debugger.getPossibleBreakpoints': {
        const scriptId = String(params.start?.scriptId ?? '');
        const startLine = Number(params.start?.lineNumber ?? 0);
        const endLine = Number(params.end?.lineNumber ?? startLine + 1);
        const locations = [];
        for (let line = startLine; line <= Math.min(endLine, startLine + 200); line++) {
          locations.push({ scriptId, lineNumber: line, columnNumber: 0 });
        }
        reply({ locations });
        return;
      }
      case 'Debugger.setBreakpointByUrl': {
        const bpId = `bake-bp-${nextBreakpointId++}`;
        const lineNumber = Number(params.lineNumber ?? 0);
        const columnNumber = Number(params.columnNumber ?? 0);
        const url = typeof params.url === 'string' ? params.url : undefined;
        breakpoints.set(bpId, { url, lineNumber, columnNumber });
        const matched = url ? target?.listScripts?.().find((s) => s.url === url) : undefined;
        reply({
          breakpointId: bpId,
          locations: matched ? [{ scriptId: matched.scriptId, lineNumber, columnNumber }] : [],
        });
        return;
      }
      case 'Debugger.removeBreakpoint': {
        if (typeof params.breakpointId === 'string') breakpoints.delete(params.breakpointId);
        reply({});
        return;
      }
      case 'Debugger.setAsyncCallStackDepth':
      case 'Debugger.setPauseOnExceptions':
      case 'Debugger.setBlackboxPatterns':
      case 'Debugger.setSkipAllPauses':
      case 'Debugger.setBreakpointsActive':
        reply({});
        return;
      case 'Log.enable':
        client.logEnabled = true;
        reply({});
        return;
      case 'Log.disable':
      case 'Log.clear':
        if (method === 'Log.disable') client.logEnabled = false;
        reply({});
        return;
      case 'Network.enable':
        client.networkEnabled = true;
        reply({});
        for (const cached of bufferedNetworkEvents.get(client.targetId) ?? []) {
          if (client.ws.open) client.ws.sendText(cached);
        }
        return;
      case 'Network.disable':
        client.networkEnabled = false;
        reply({});
        return;
      case 'Network.getResponseBody': {
        const requestId = String(params.requestId ?? '');
        const stored = responseBodiesByTarget.get(client.targetId)?.map.get(requestId);
        if (!stored) {
          replyError(-32000, `No resource body stored for request ${requestId}`);
          return;
        }
        reply({ body: stored.body, base64Encoded: stored.base64Encoded });
        return;
      }
      case 'Profiler.enable':
        client.profilerEnabled = true;
        reply({});
        return;
      case 'Profiler.disable':
        client.profilerEnabled = false;
        reply({});
        return;
      case 'Profiler.setSamplingInterval':
        if (typeof params.interval === 'number' && params.interval > 0) {
          client.samplingIntervalUs = params.interval;
        }
        reply({});
        return;
      case 'Profiler.start':
        client.profilerFallbackStartUs = Math.round(performance.now() * 1000);
        target?.startProfiler?.(client.samplingIntervalUs);
        reply({});
        return;
      case 'Profiler.stop': {
        const nowUs = Math.round(performance.now() * 1000);
        let recording: RawCpuRecording = {
          startTimeUs: client.profilerFallbackStartUs || Math.max(0, nowUs - 1000),
          endTimeUs: nowUs,
          samples: [],
        };
        if (target?.stopProfiler) {
          try {
            const live = await target.stopProfiler();
            if (live && typeof live === 'object') recording = live;
          } catch {}
        }
        reply({ profile: buildCpuProfile(recording) });
        return;
      }
      case 'HeapProfiler.enable':
        client.heapProfilerEnabled = true;
        reply({});
        return;
      case 'HeapProfiler.disable':
        client.heapProfilerEnabled = false;
        reply({});
        return;
      case 'HeapProfiler.collectGarbage':
        if (target?.collectGarbage) {
          try {
            await target.collectGarbage();
          } catch {}
        }
        reply({});
        return;
      case 'HeapProfiler.takeHeapSnapshot': {
        let graph: RawHeapGraph = {
          nodes: [
            { id: 1, type: 'object', name: 'globalThis', selfSize: 256 },
            { id: 2, type: 'native', name: target?.title ?? 'BakeNative Runtime', selfSize: 4096 },
          ],
          edges: [{ from: 1, to: 2, type: 'property', nameOrIndex: 'runtime' }],
        };
        if (target?.takeHeapSnapshot) {
          try {
            const live = await target.takeHeapSnapshot();
            if (live && Array.isArray(live.nodes) && live.nodes.length > 0) {
              graph = live;
            }
          } catch {}
        }
        const json = buildV8HeapSnapshot(graph);
        const total = json.length;
        // V8/Chromium DevTools initializes HeapSnapshotLoader only when `finished: true` arrives,
        // BEFORE streaming `addHeapSnapshotChunk` frames.
        if (params.reportProgress) {
          sendEvent(client, 'HeapProfiler.reportHeapSnapshotProgress', {
            done: total,
            total,
            finished: true,
          });
        }
        for (let offset = 0; offset < total; offset += SNAPSHOT_CHUNK_SIZE) {
          const chunk = json.slice(offset, offset + SNAPSHOT_CHUNK_SIZE);
          sendEvent(client, 'HeapProfiler.addHeapSnapshotChunk', { chunk });
        }
        reply({});
        return;
      }
      case 'HeapProfiler.startSampling':
        target?.startHeapSampling?.();
        reply({});
        return;
      case 'HeapProfiler.stopSampling': {
        let samples: RawHeapSample[] = [];
        if (target?.stopHeapSampling) {
          try {
            const live = await target.stopHeapSampling();
            if (Array.isArray(live)) samples = live;
          } catch {}
        }
        reply({ profile: buildSamplingHeapProfile(samples) });
        return;
      }
      case 'Page.enable':
      case 'Target.setAutoAttach':
      case 'DOM.enable':
      case 'CSS.enable':
        reply({});
        return;
      case 'Page.getResourceTree':
      case 'Page.getFrameTree': {
        const frameUrl = `bakenative://${target?.platform ?? 'app'}/${client.targetId}`;
        reply({
          frameTree: {
            frame: {
              id: 'bake-root',
              loaderId: 'bake-loader-1',
              url: frameUrl,
              domainAndRegistry: 'bakenative',
              securityOrigin: `bakenative://${target?.platform ?? 'app'}`,
              mimeType: 'text/html',
            },
            resources: [],
          },
        });
        return;
      }
      case 'Page.getNavigationHistory': {
        const frameUrl = `bakenative://${target?.platform ?? 'app'}/${client.targetId}`;
        reply({
          currentIndex: 0,
          entries: [
            {
              id: 1,
              url: frameUrl,
              userTypedURL: frameUrl,
              title: target?.title ?? client.targetId,
              transitionType: 'typed',
            },
          ],
        });
        return;
      }
      default:
        // Return an empty result for harmless DevTools capability probes so Chrome DevTools
        // connects cleanly without spamming unsupported-method alerts.
        reply({});
    }
  };

  const handleHttp = (req: IncomingMessage, res: ServerResponse) => {
    if (!isAllowedLoopbackHost(req.headers.host)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${host}:${port}`);
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    const pathname = url.pathname;

    if (pathname === '/json' || pathname === '/json/list') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(listTargetDescriptors(), null, 2));
      return;
    }

    if (pathname === '/json/version') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(
        JSON.stringify({
          Browser: `BakeNative/${COMPAT.runtime.version}`,
          'Protocol-Version': '1.3',
          'User-Agent': `BakeNative/${COMPAT.runtime.version} (Hermes)`,
          'V8-Version': 'Hermes',
        }),
      );
      return;
    }

    if (pathname === '/__bake/last-error.md' && req.method === 'GET') {
      if (!lastError) {
        res.writeHead(204, { 'cache-control': 'no-store' }).end();
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(lastError.agentPrompt ?? `${lastError.title}\n\n${lastError.message}`);
      return;
    }

    if (pathname === '/__bake/last-error.json' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(lastError, null, 2));
      return;
    }

    if (pathname === '/__bake/reload' && req.method === 'POST') {
      if (!isAllowedDevToolsOrigin(req.headers.origin)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      res.writeHead(204).end();
      void options.onReloadRequest?.();
      return;
    }

    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(302, { Location: `/devtools/js_app.html${url.search}` });
      res.end();
      return;
    }

    if (handleDebuggerFrontend(req, res, pathname, url.search)) {
      return;
    }

    if (pluginRegistry.handleRequest(req, res, pathname, url.search)) {
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  };

  const server: Server = createServer(handleHttp);

  server.on('upgrade', (req, socket, head) => {
    if (!isAllowedLoopbackHost(req.headers.host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${host}:${port}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const pathname = url.pathname;
    let targetId: string | null = null;
    if (pathname.startsWith('/inspector/debug/') && pathname.length > '/inspector/debug/'.length) {
      try {
        targetId = decodeURIComponent(pathname.slice('/inspector/debug/'.length));
      } catch {
        targetId = pathname.slice('/inspector/debug/'.length);
      }
    } else if (pathname === '/inspector/debug' || pathname === '/inspector/device') {
      targetId = url.searchParams.get('target') ?? firstTargetId();
    } else if (pathname.length > 1 && targets.has(pathname.slice(1))) {
      targetId = pathname.slice(1);
    } else {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ws = acceptWebSocketUpgrade(req, socket, head);
    if (!ws) return;

    const session: ClientSession = {
      ws,
      targetId,
      runtimeEnabled: false,
      debuggerEnabled: false,
      networkEnabled: false,
      logEnabled: false,
      profilerEnabled: false,
      heapProfilerEnabled: false,
      samplingIntervalUs: 16000,
      profilerFallbackStartUs: 0,
      announcedScripts: new Set(),
    };
    clients.add(session);
    ws.onMessage((text) => {
      void handleCdpRequest(session, text).catch(() => {});
    });
    ws.onClose(() => {
      clients.delete(session);
    });
  });

  port = await new Promise<number>((done, fail) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE' || options.port === 0 || options.portExplicit) {
        return fail(err);
      }
      server.listen(0, host, () => done((server.address() as AddressInfo).port));
    });
    server.listen(port, host, () => done((server.address() as AddressInfo).port));
  });

  writeDevToolsDiscovery({
    pid: process.pid,
    host,
    port,
    baseUrl: `http://${host}:${port}`,
    root: options.projectRoot,
    startedAt: Date.now(),
  });

  // Run BakePlugin.configureDevTools() after the port is bound so `api.baseUrl` is final.
  for (const plugin of activePlugins) {
    if (!plugin.configureDevTools) continue;
    await plugin.configureDevTools(pluginRegistry.api, {
      root: options.projectRoot,
      command: 'dev',
      targets: options.targets ?? [],
      runtimeVersion: COMPAT.runtime.version,
      logger: defaultLogger,
    });
    activePluginNames.push(plugin.name);
  }

  return {
    port,
    host,
    baseUrl: `http://${host}:${port}`,
    pluginNames: activePluginNames,
    hasFrontend: () => frontendDir !== null,
    ensureFrontend,
    devtoolsFrontendUrl,
    chromeDevtoolsProtocolUrl,
    wsDebuggerUrl,
    nativeDevPreamble: () => pluginRegistry.renderNativeDevPreamble(),
    webDevPreamble: () => pluginRegistry.renderWebDevPreamble(),
    devOnlyModulePatterns: () => pluginRegistry.devOnlyModulePatterns(),
    registerTarget(adapter) {
      targets.set(adapter.id, adapter);
    },
    unregisterTarget(targetId) {
      targets.delete(targetId);
      bufferedEvents.delete(targetId);
      bufferedNetworkEvents.delete(targetId);
      responseBodiesByTarget.delete(targetId);
      executionContextByTarget.delete(targetId);
    },
    listTargetDescriptors,
    emitConsole(targetId, level, args, timestamp = Date.now()) {
      const cdpType = level === 'warn' ? 'warning' : level;
      recordAndBroadcast(
        targetId,
        'Runtime.consoleAPICalled',
        {
          type: cdpType,
          args,
          executionContextId: getExecutionContextId(targetId),
          timestamp,
        },
        (c) => c.runtimeEnabled,
      );
    },
    emitException(targetId, payload) {
      lastError = payload;
      const callFrames = payload.frames.map((f) => ({
        functionName: f.functionName === '<anonymous>' ? '' : f.functionName,
        scriptId: f.file,
        url: f.file.includes('://') ? f.file : `bakenative://app/${f.file}`,
        lineNumber: Math.max(0, f.line - 1),
        columnNumber: Math.max(0, f.column - 1),
      }));
      recordAndBroadcast(
        targetId,
        'Runtime.exceptionThrown',
        {
          timestamp: payload.timestamp,
          exceptionDetails: {
            exceptionId: nextExceptionId++,
            text: payload.title,
            lineNumber: callFrames[0]?.lineNumber ?? 0,
            columnNumber: callFrames[0]?.columnNumber ?? 0,
            url: callFrames[0]?.url,
            stackTrace: callFrames.length ? { callFrames } : undefined,
            exception: {
              type: 'object',
              subtype: 'error',
              className: 'Error',
              description: payload.message,
            },
          },
        },
        (c) => c.runtimeEnabled,
      );
    },
    getLastError() {
      return lastError;
    },
    clearLastError() {
      lastError = null;
    },
    emitBindingCalled(targetId, name, payload) {
      recordAndBroadcast(
        targetId,
        'Runtime.bindingCalled',
        { name, payload, executionContextId: 1 },
        (c) => c.runtimeEnabled,
        false,
      );
    },
    emitNetworkEvent(targetId, event) {
      const wallTime = (event.timestamp ?? Date.now()) / 1000;
      const monoTs = performance.now() / 1000;
      if (event.phase === 'request') {
        recordAndBroadcast(
          targetId,
          'Network.requestWillBeSent',
          {
            requestId: event.requestId,
            loaderId: targetId,
            documentURL: `bakenative://${targetId}`,
            request: {
              url: event.url,
              method: event.method ?? 'GET',
              headers: event.requestHeaders ?? {},
              ...(event.postData !== undefined ? { postData: event.postData, hasPostData: true } : {}),
            },
            timestamp: monoTs,
            wallTime,
            initiator: { type: 'script' },
            type: 'Fetch',
          },
          (c) => c.networkEnabled,
          'network',
        );
      } else if (event.phase === 'response') {
        const bodyLen = event.encodedDataLength ?? (event.responseBody ? Buffer.byteLength(event.responseBody, 'utf8') : 0);
        if (event.responseBody !== undefined) {
          storeResponseBody(targetId, event.requestId, event.responseBody, false);
        }
        recordAndBroadcast(
          targetId,
          'Network.responseReceived',
          {
            requestId: event.requestId,
            loaderId: targetId,
            timestamp: monoTs,
            type: 'Fetch',
            response: {
              url: event.url,
              status: event.status ?? 200,
              statusText: event.statusText ?? 'OK',
              headers: event.responseHeaders ?? {},
              mimeType: event.mimeType ?? 'application/json',
              encodedDataLength: bodyLen,
            },
          },
          (c) => c.networkEnabled,
          'network',
        );
        if (bodyLen > 0) {
          recordAndBroadcast(
            targetId,
            'Network.dataReceived',
            {
              requestId: event.requestId,
              timestamp: monoTs,
              dataLength: bodyLen,
              encodedDataLength: bodyLen,
            },
            (c) => c.networkEnabled,
            'network',
          );
        }
        recordAndBroadcast(
          targetId,
          'Network.loadingFinished',
          { requestId: event.requestId, timestamp: monoTs, encodedDataLength: bodyLen },
          (c) => c.networkEnabled,
          'network',
        );
      } else {
        recordAndBroadcast(
          targetId,
          'Network.loadingFailed',
          {
            requestId: event.requestId,
            timestamp: monoTs,
            type: 'Fetch',
            errorText: event.errorText ?? 'Network request failed',
          },
          (c) => c.networkEnabled,
          'network',
        );
      }
    },
    emitLogEntry(targetId, level, text) {
      recordAndBroadcast(
        targetId,
        'Log.entryAdded',
        {
          entry: {
            source: 'other',
            level,
            text,
            timestamp: Date.now(),
          },
        },
        (c) => c.logEnabled,
        false,
      );
    },
    notifyScriptsUpdated(targetId, force = false) {
      for (const c of clients) {
        if (c.targetId === targetId && c.debuggerEnabled) {
          announceScripts(c, force);
        }
      }
    },
    notifyTargetReloaded(targetId) {
      const target = targets.get(targetId);
      const nextCtxId = nextExecutionContextId++;
      executionContextByTarget.set(targetId, nextCtxId);
      for (const c of clients) {
        if (c.targetId !== targetId || !c.ws.open) continue;
        if (c.runtimeEnabled) {
          sendEvent(c, 'Runtime.executionContextsCleared', {});
          sendEvent(c, 'Runtime.executionContextCreated', {
            context: {
              id: nextCtxId,
              origin: `bakenative://${target?.platform ?? 'app'}`,
              name: target?.title ?? targetId,
              uniqueId: `bake-ctx-${targetId}-${nextCtxId}`,
              auxData: { isDefault: true, type: 'default' },
            },
          });
        }
        if (c.debuggerEnabled) {
          announceScripts(c, true);
        }
      }
    },
    async close() {
      removeDevToolsDiscovery(options.projectRoot, process.pid, port);
      for (const c of [...clients]) {
        c.ws.close(1001, 'Dev server shutting down');
      }
      clients.clear();
      await pluginRegistry.dispose();
      server.closeAllConnections?.();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
