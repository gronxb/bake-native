// Chrome DevTools Protocol (CDP) + Rozenite HTTP/WebSocket server for `bake dev`.
//
// Exposes:
//   - GET  /json, /json/list      Standard Chrome DevTools target descriptors
//   - GET  /json/version          Protocol version metadata
//   - GET  /rozenite/*            Rozenite plugin host & DevTools shell (official middleware or built-in)
//   - POST /__bake/reload         Triggers a full reload across active targets
//   - WS   /inspector/debug       CDP JSON-RPC 2.0 session (Runtime, Debugger, Network, Log, Rozenite bindings)
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { COMPAT } from '../compat.js';
import type { DevErrorPayload } from '../dev-symbolicate.ts';
import { createRozeniteHost, type RozeniteHost, type RozeniteOptions } from './rozenite.ts';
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
  status?: number;
  statusText?: string;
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
}

interface ClientSession {
  ws: WsConnection;
  targetId: string;
  runtimeEnabled: boolean;
  debuggerEnabled: boolean;
  networkEnabled: boolean;
  logEnabled: boolean;
  announcedScripts: Set<string>;
}

export interface DevToolsServerOptions {
  projectRoot: string;
  port?: number;
  portExplicit?: boolean;
  rozenite?: RozeniteOptions;
  onReloadRequest?: () => void | Promise<void>;
}

export interface DevToolsServer {
  readonly port: number;
  readonly host: string;
  readonly baseUrl: string;
  readonly rozeniteUrl: string;
  readonly rozenite: RozeniteHost;
  /** Build the Chrome `devtools://` URL for `targetId` (or the first registered target). */
  devtoolsFrontendUrl(targetId?: string): string;
  /** Build the Rozenite UI URL for `targetId` (or the first registered target). */
  rozeniteAppUrl(targetId?: string): string;
  /** Build the CDP WebSocket URL for `targetId`. */
  wsDebuggerUrl(targetId?: string): string;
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
  notifyScriptsUpdated(targetId: string): void;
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
  rozeniteUrl: string;
  metadata: {
    platform: string;
    runtime: string;
    rozenitePlugins: string[];
  };
}

const DEFAULT_DEVTOOLS_PORT = 8097;
const MAX_BUFFERED_EVENTS = 50;

export async function createDevToolsServer(options: DevToolsServerOptions): Promise<DevToolsServer> {
  const rozenite = await createRozeniteHost(options.projectRoot, options.rozenite);
  const targets = new Map<string, DevToolsTargetAdapter>();
  const clients = new Set<ClientSession>();
  const bufferedEvents = new Map<string, string[]>();
  let nextExceptionId = 1;
  let lastError: DevErrorPayload | null = null;

  const host = '127.0.0.1';
  let port = options.port ?? DEFAULT_DEVTOOLS_PORT;

  const firstTargetId = () => targets.keys().next().value ?? 'default';

  const wsPathFor = (targetId: string) => `/inspector/debug?target=${encodeURIComponent(targetId)}`;

  const wsDebuggerUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    return `ws://${host}:${port}${wsPathFor(id)}`;
  };

  const devtoolsFrontendUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    return `devtools://devtools/bundled/inspector.html?experiments=true&v8only=true&ws=${host}:${port}${wsPathFor(id)}`;
  };

  const rozeniteAppUrl = (targetId?: string) => {
    const id = targetId ?? firstTargetId();
    return `http://${host}:${port}/rozenite/app?ws=${encodeURIComponent(wsDebuggerUrl(id))}&appId=${encodeURIComponent(id)}`;
  };

  const listTargetDescriptors = (): CdpTargetDescriptor[] => {
    const out: CdpTargetDescriptor[] = [];
    for (const target of targets.values()) {
      const wsUrl = wsDebuggerUrl(target.id);
      const frontendUrl = devtoolsFrontendUrl(target.id);
      out.push({
        id: target.id,
        title: target.title,
        description: target.description ?? `BakeNative ${target.platform} target`,
        type: 'node',
        url: `bakenative://${target.platform}/${target.id}`,
        webSocketDebuggerUrl: wsUrl,
        devtoolsFrontendUrl: frontendUrl,
        devtoolsFrontendUrlCompat: frontendUrl,
        rozeniteUrl: rozeniteAppUrl(target.id),
        metadata: {
          platform: target.platform,
          runtime: target.platform === 'web' ? 'browser' : 'hermes',
          rozenitePlugins: rozenite.plugins.map((p) => p.name),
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
    buffer = true,
  ) => {
    const frame = JSON.stringify({ method, params });
    if (buffer) {
      const list = bufferedEvents.get(targetId) ?? [];
      list.push(frame);
      if (list.length > MAX_BUFFERED_EVENTS) list.shift();
      bufferedEvents.set(targetId, list);
    }
    for (const c of clients) {
      if (c.targetId === targetId && c.ws.open && predicate(c)) {
        c.ws.sendText(frame);
      }
    }
  };

  const announceScripts = (client: ClientSession) => {
    const target = targets.get(client.targetId);
    if (!target?.listScripts) return;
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
        executionContextId: 1,
        hash: s.scriptId,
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
        sendEvent(client, 'Runtime.executionContextCreated', {
          context: {
            id: 1,
            origin: `bakenative://${target?.platform ?? 'app'}`,
            name: target?.title ?? client.targetId,
            uniqueId: `bake-ctx-${client.targetId}`,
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
      case 'Debugger.setAsyncCallStackDepth':
      case 'Debugger.setPauseOnExceptions':
      case 'Debugger.setBlackboxPatterns':
      case 'Debugger.setSkipAllPauses':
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
        return;
      case 'Network.disable':
        client.networkEnabled = false;
        reply({});
        return;
      case 'Page.enable':
      case 'Page.getResourceTree':
      case 'Profiler.enable':
      case 'HeapProfiler.enable':
      case 'Target.setAutoAttach':
      case 'DOM.enable':
      case 'CSS.enable':
        reply(method === 'Page.getResourceTree' ? { frameTree: { frame: { id: 'bake-root', url: `bakenative://${target?.platform ?? 'app'}` }, resources: [] } } : {});
        return;
      default:
        // Return an empty result for harmless DevTools capability probes so Chrome DevTools
        // connects cleanly without spamming unsupported-method alerts.
        reply({});
    }
  };

  const handleHttp = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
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
      res.writeHead(302, { Location: `/rozenite/app${url.search}` });
      res.end();
      return;
    }

    if (rozenite.handleRequest(req, res, pathname)) {
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  };

  const server: Server = createServer(handleHttp);

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    const pathname = url.pathname;
    let targetId: string | null = null;
    if (pathname === '/inspector/debug' || pathname === '/inspector/device') {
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
      announcedScripts: new Set(),
    };
    clients.add(session);
    ws.onMessage((text) => {
      void handleCdpRequest(session, text);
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

  return {
    port,
    host,
    baseUrl: `http://${host}:${port}`,
    rozeniteUrl: `http://${host}:${port}/rozenite/app`,
    rozenite,
    devtoolsFrontendUrl,
    rozeniteAppUrl,
    wsDebuggerUrl,
    registerTarget(adapter) {
      targets.set(adapter.id, adapter);
    },
    unregisterTarget(targetId) {
      targets.delete(targetId);
      bufferedEvents.delete(targetId);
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
          executionContextId: 1,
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
        url: f.file,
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
      const ts = (event.timestamp ?? Date.now()) / 1000;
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
              headers: {},
            },
            timestamp: ts,
            wallTime: ts,
            initiator: { type: 'script' },
            type: 'Fetch',
          },
          (c) => c.networkEnabled,
          false,
        );
      } else if (event.phase === 'response') {
        recordAndBroadcast(
          targetId,
          'Network.responseReceived',
          {
            requestId: event.requestId,
            loaderId: targetId,
            timestamp: ts,
            type: 'Fetch',
            response: {
              url: event.url,
              status: event.status ?? 200,
              statusText: event.statusText ?? 'OK',
              headers: {},
              mimeType: 'application/json',
            },
          },
          (c) => c.networkEnabled,
          false,
        );
        recordAndBroadcast(
          targetId,
          'Network.loadingFinished',
          { requestId: event.requestId, timestamp: ts, encodedDataLength: 0 },
          (c) => c.networkEnabled,
          false,
        );
      } else {
        recordAndBroadcast(
          targetId,
          'Network.loadingFailed',
          {
            requestId: event.requestId,
            timestamp: ts,
            type: 'Fetch',
            errorText: event.errorText ?? 'Network request failed',
          },
          (c) => c.networkEnabled,
          false,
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
    notifyScriptsUpdated(targetId) {
      for (const c of clients) {
        if (c.targetId === targetId && c.debuggerEnabled) {
          announceScripts(c);
        }
      }
    },
    async close() {
      for (const c of [...clients]) {
        c.ws.close(1001, 'Dev server shutting down');
      }
      clients.clear();
      await rozenite.dispose();
      server.closeAllConnections?.();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
