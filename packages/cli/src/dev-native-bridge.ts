// Native dev runtime bridge between `bake dev` (CLI) and the in-app `dev-overlay.js` /
// `dev-bridge.js` running inside Hermes.
//
// Uses two existing zero-overhead channels:
//   - CLI -> Host: `DevHost.request({ type: 'js', modules: [] }, utf8Js)` (Hermes evaluates
//     plain UTF-8 JS directly alongside `.hbc` patches, in <1ms without spawning hermesc).
//   - Host -> CLI: structured `\u0001bake:dev <json>` lines sent over `HostFrame::Console`,
//     intercepted before user logs are printed so terminal output stays clean.
import type { DevHost } from './dev-protocol.ts';
import type { DevErrorPayload, DevSourceMapIndex } from './dev-symbolicate.ts';
import type { CdpEvalReply, CdpNetworkEvent, CdpRemoteObject, DevToolsTargetAdapter } from './devtools/cdp-server.ts';

export const DEV_EVENT_PREFIX = '\u0001bake:dev ';

export type NativeDevBridgeEvent =
  | { type: 'error'; kind?: string; name?: string; message: string; stack?: string }
  | { type: 'hmrError'; kind?: string; name?: string; message: string; stack?: string; modules?: string[] }
  | { type: 'reloadRequest' }
  | { type: 'copyForAgent'; text: string }
  | { type: 'openEditor'; file: string; line?: number; column?: number }
  | { type: 'cdpConsole'; level: string; args: CdpRemoteObject[]; timestamp?: number }
  | { type: 'cdpBinding'; name: string; payload: string }
  | {
      type: 'cdpNetwork';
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
  | {
      type: 'cdpEvalResult';
      id: number;
      result?: CdpRemoteObject;
      exceptionDetails?: { text: string; name?: string; stack?: string };
    }
  | { type: 'cdpPropsResult'; id: number; result: unknown[] };

/** Parse a `\u0001bake:dev <json>` control line emitted by `dev-overlay.js` / `dev-bridge.js`, or null for ordinary logs. */
export function parseNativeDevEvent(line: string): NativeDevBridgeEvent | null {
  const idx = line.indexOf(DEV_EVENT_PREFIX);
  if (idx < 0) return null;
  const raw = line.slice(idx + DEV_EVENT_PREFIX.length).trim();
  if (!raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
      return parsed as NativeDevBridgeEvent;
    }
  } catch {}
  return null;
}

/** Build a small JS snippet to show the native error modal in-app. */
export function buildShowOverlayScript(payload: DevErrorPayload): Buffer {
  // Trim rawStack / long messages / excessive diagnostic items so the frame stays compact
  // while keeping full source-mapped frames, highlighted code frames, and multi-error tabs.
  const compact: DevErrorPayload = {
    ...payload,
    rawStack: payload.rawStack ? payload.rawStack.slice(0, 3000) : undefined,
    frames: payload.frames.slice(0, 20),
    ...(payload.items?.length ? { items: payload.items.slice(0, 8) } : {}),
  };
  return Buffer.from(
    `if (globalThis.__bakeDevOverlay) { globalThis.__bakeDevOverlay.show(${JSON.stringify(compact)}); } globalThis.__bakeHmrLastLevel = 0;\n`,
    'utf8',
  );
}

/** Build a small JS snippet to hide the native error modal in-app. */
export function buildHideOverlayScript(): Buffer {
  return Buffer.from(
    `if (globalThis.__bakeDevOverlay) { globalThis.__bakeDevOverlay.hide(); } globalThis.__bakeHmrLastLevel = 0;\n`,
    'utf8',
  );
}

export interface NativeCdpBridge {
  readonly adapter: DevToolsTargetAdapter;
  handleEvent(event: NativeDevBridgeEvent): boolean;
  showErrorOverlay(payload: DevErrorPayload): Promise<void>;
  hideErrorOverlay(): Promise<void>;
  dispose(): void;
}

const CDP_RPC_TIMEOUT_MS = 5000;

export function createNativeCdpBridge(options: {
  target: string;
  getHost: () => DevHost | undefined;
  sourceMapIndex: DevSourceMapIndex;
}): NativeCdpBridge {
  const { target, getHost, sourceMapIndex } = options;
  let nextReqId = 1;
  const pendingEval = new Map<
    number,
    { resolve: (reply: CdpEvalReply) => void; timer: ReturnType<typeof setTimeout> }
  >();
  const pendingProps = new Map<number, { resolve: (props: unknown[]) => void; timer: ReturnType<typeof setTimeout> }>();

  const evalSnippet = async (js: string): Promise<boolean> => {
    const host = getHost();
    if (!host?.open) return false;
    try {
      const answer = await host.request({ type: 'js', modules: [] }, Buffer.from(js, 'utf8'), CDP_RPC_TIMEOUT_MS);
      return answer.ok;
    } catch {
      return false;
    }
  };

  const adapter: DevToolsTargetAdapter = {
    id: target,
    title: `BakeNative (${target})`,
    description: `BakeNative Hermes runtime on ${target}`,
    platform: target,
    evaluate(expression, returnByValue = false) {
      const host = getHost();
      if (!host?.open) {
        return Promise.resolve({
          exceptionDetails: { text: `${target} host is not connected` },
        });
      }
      const id = nextReqId++;
      return new Promise<CdpEvalReply>((resolve) => {
        const timer = setTimeout(() => {
          pendingEval.delete(id);
          resolve({ exceptionDetails: { text: `Evaluation timed out on ${target}` } });
        }, CDP_RPC_TIMEOUT_MS);
        pendingEval.set(id, { resolve, timer });
        const js = `if (globalThis.__bakeDevBridge) { globalThis.__bakeDevBridge.evalForCdp(${id}, ${JSON.stringify(expression)}, ${Boolean(returnByValue)}); } globalThis.__bakeHmrLastLevel = 0;\n`;
        void evalSnippet(js).then((ok) => {
          if (!ok && pendingEval.has(id)) {
            const p = pendingEval.get(id)!;
            clearTimeout(p.timer);
            pendingEval.delete(id);
            p.resolve({ exceptionDetails: { text: `Failed to dispatch evaluation to ${target}` } });
          }
        });
      });
    },
    getProperties(objectId, ownProperties = true) {
      const host = getHost();
      if (!host?.open) return Promise.resolve([]);
      const id = nextReqId++;
      return new Promise<unknown[]>((resolve) => {
        const timer = setTimeout(() => {
          pendingProps.delete(id);
          resolve([]);
        }, CDP_RPC_TIMEOUT_MS);
        pendingProps.set(id, { resolve, timer });
        const js = `if (globalThis.__bakeDevBridge) { globalThis.__bakeDevBridge.getProperties(${id}, ${JSON.stringify(objectId)}, ${Boolean(ownProperties)}); } globalThis.__bakeHmrLastLevel = 0;\n`;
        void evalSnippet(js).then((ok) => {
          if (!ok && pendingProps.has(id)) {
            const p = pendingProps.get(id)!;
            clearTimeout(p.timer);
            pendingProps.delete(id);
            p.resolve([]);
          }
        });
      });
    },
    callFunctionOn(objectId, functionDeclaration, args = [], returnByValue = false) {
      const host = getHost();
      if (!host?.open) {
        return Promise.resolve({ exceptionDetails: { text: `${target} host is not connected` } });
      }
      const id = nextReqId++;
      return new Promise<CdpEvalReply>((resolve) => {
        const timer = setTimeout(() => {
          pendingEval.delete(id);
          resolve({ exceptionDetails: { text: `callFunctionOn timed out on ${target}` } });
        }, CDP_RPC_TIMEOUT_MS);
        pendingEval.set(id, { resolve, timer });
        const js = `if (globalThis.__bakeDevBridge) { globalThis.__bakeDevBridge.callFunctionOn(${id}, ${JSON.stringify(objectId ?? null)}, ${JSON.stringify(functionDeclaration)}, ${JSON.stringify(args)}, ${Boolean(returnByValue)}); } globalThis.__bakeHmrLastLevel = 0;\n`;
        void evalSnippet(js).then((ok) => {
          if (!ok && pendingEval.has(id)) {
            const p = pendingEval.get(id)!;
            clearTimeout(p.timer);
            pendingEval.delete(id);
            p.resolve({ exceptionDetails: { text: `Failed to dispatch callFunctionOn to ${target}` } });
          }
        });
      });
    },
    releaseObject(objectId) {
      const js = `if (globalThis.__bakeDevBridge) { globalThis.__bakeDevBridge.releaseObject(${JSON.stringify(objectId)}); } globalThis.__bakeHmrLastLevel = 0;\n`;
      void evalSnippet(js);
    },
    addBinding(name) {
      const js = `if (globalThis.__bakeDevBridge) { globalThis.__bakeDevBridge.addBinding(${JSON.stringify(name)}); } globalThis.__bakeHmrLastLevel = 0;\n`;
      void evalSnippet(js);
    },
    listScripts() {
      return sourceMapIndex.listAppSources().map((s) => ({
        scriptId: s.file,
        url: s.file,
        absPath: s.abs,
      }));
    },
  };

  return {
    adapter,
    handleEvent(event) {
      if (event.type === 'cdpEvalResult') {
        const p = pendingEval.get(event.id);
        if (p) {
          pendingEval.delete(event.id);
          clearTimeout(p.timer);
          p.resolve({
            result: event.result,
            exceptionDetails: event.exceptionDetails,
          });
        }
        return true;
      }
      if (event.type === 'cdpPropsResult') {
        const p = pendingProps.get(event.id);
        if (p) {
          pendingProps.delete(event.id);
          clearTimeout(p.timer);
          p.resolve(event.result ?? []);
        }
        return true;
      }
      return false;
    },
    async showErrorOverlay(payload) {
      const host = getHost();
      if (!host?.open) return;
      try {
        await host.request({ type: 'js', modules: [] }, buildShowOverlayScript(payload), CDP_RPC_TIMEOUT_MS);
      } catch {}
    },
    async hideErrorOverlay() {
      const host = getHost();
      if (!host?.open) return;
      try {
        await host.request({ type: 'js', modules: [] }, buildHideOverlayScript(), CDP_RPC_TIMEOUT_MS);
      } catch {}
    },
    dispose() {
      for (const p of pendingEval.values()) {
        clearTimeout(p.timer);
        p.resolve({ exceptionDetails: { text: 'Dev server closed' } });
      }
      pendingEval.clear();
      for (const p of pendingProps.values()) {
        clearTimeout(p.timer);
        p.resolve([]);
      }
      pendingProps.clear();
    },
  };
}
