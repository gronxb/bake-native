// Zero-dependency CDP JSON-RPC 2.0 client & pure data aggregators for `bake cdp`.
// Speaks standard Chrome DevTools Protocol over Node's built-in `WebSocket` and `fetch`,
// so CLI agents read the exact same live state (console, network, scripts, heap, CPU, eval)
// that Chrome DevTools displays.
import type { CdpTargetDescriptor } from './cdp-server.ts';
import type { CdpCpuProfile } from './cpu-profile.ts';

export interface CdpEventMessage {
  method: string;
  params: Record<string, any>;
}

export interface CorrelatedNetworkRequest {
  requestId: string;
  url: string;
  method: string;
  requestHeaders: Record<string, string>;
  postData?: string;
  status?: number;
  statusText?: string;
  mimeType?: string;
  responseHeaders?: Record<string, string>;
  encodedDataLength?: number;
  durationMs?: number;
  state: 'pending' | 'finished' | 'failed';
  errorText?: string;
  timestamp?: number;
  responseBody?: string;
  base64Encoded?: boolean;
}

export interface ConsoleRecord {
  kind: 'console' | 'exception';
  level: string;
  text: string;
  args?: unknown[];
  timestamp?: number;
  stackTrace?: unknown;
}

export interface HeapSnapshotSummary {
  nodeCount: number;
  edgeCount: number;
  totalSelfSize: number;
  topConstructors: { name: string; count: number; selfSize: number }[];
}

export interface CpuProfileSummary {
  durationMs: number;
  sampleCount: number;
  topFunctions: { functionName: string; url: string; lineNumber: number; hitCount: number; selfMs: number }[];
}

/** Pure aggregator: correlate CDP `Network.*` events by `requestId` in chronological order. */
export function correlateNetworkEvents(events: readonly CdpEventMessage[]): CorrelatedNetworkRequest[] {
  const byId = new Map<string, CorrelatedNetworkRequest>();
  const startMono = new Map<string, number>();

  const ensure = (requestId: string): CorrelatedNetworkRequest => {
    let rec = byId.get(requestId);
    if (!rec) {
      rec = {
        requestId,
        url: '',
        method: 'GET',
        requestHeaders: {},
        state: 'pending',
      };
      byId.set(requestId, rec);
    }
    return rec;
  };

  for (const ev of events) {
    const p = ev.params ?? {};
    const id = typeof p.requestId === 'string' ? p.requestId : '';
    if (!id) continue;

    if (ev.method === 'Network.requestWillBeSent') {
      const rec = ensure(id);
      const req = p.request ?? {};
      rec.url = String(req.url ?? rec.url);
      rec.method = String(req.method ?? rec.method);
      if (req.headers && typeof req.headers === 'object') rec.requestHeaders = req.headers;
      if (typeof req.postData === 'string') rec.postData = req.postData;
      if (typeof p.wallTime === 'number') rec.timestamp = Math.round(p.wallTime * 1000);
      if (typeof p.timestamp === 'number') startMono.set(id, p.timestamp);
    } else if (ev.method === 'Network.responseReceived') {
      const rec = ensure(id);
      const res = p.response ?? {};
      if (res.url) rec.url = String(res.url);
      if (typeof res.status === 'number') rec.status = res.status;
      if (typeof res.statusText === 'string') rec.statusText = res.statusText;
      if (typeof res.mimeType === 'string') rec.mimeType = res.mimeType;
      if (res.headers && typeof res.headers === 'object') rec.responseHeaders = res.headers;
      if (typeof res.encodedDataLength === 'number') rec.encodedDataLength = res.encodedDataLength;
    } else if (ev.method === 'Network.loadingFinished') {
      const rec = ensure(id);
      rec.state = 'finished';
      if (typeof p.encodedDataLength === 'number') rec.encodedDataLength = p.encodedDataLength;
      const t0 = startMono.get(id);
      if (t0 !== undefined && typeof p.timestamp === 'number') {
        rec.durationMs = Math.max(0, Math.round((p.timestamp - t0) * 1000));
      }
    } else if (ev.method === 'Network.loadingFailed') {
      const rec = ensure(id);
      rec.state = 'failed';
      rec.errorText = String(p.errorText ?? 'Network request failed');
      const t0 = startMono.get(id);
      if (t0 !== undefined && typeof p.timestamp === 'number') {
        rec.durationMs = Math.max(0, Math.round((p.timestamp - t0) * 1000));
      }
    }
  }

  return [...byId.values()];
}

function formatRemoteArg(arg: any): string {
  if (!arg || typeof arg !== 'object') return String(arg ?? '');
  if (arg.type === 'string') return String(arg.value ?? '');
  if (arg.type === 'undefined') return 'undefined';
  if (arg.subtype === 'null') return 'null';
  if ('unserializableValue' in arg) return String(arg.unserializableValue);
  if ('value' in arg && arg.value !== undefined) {
    return typeof arg.value === 'object' ? JSON.stringify(arg.value) : String(arg.value);
  }
  return String(arg.description ?? arg.className ?? `[${arg.type}]`);
}

/** Pure aggregator: convert CDP `Runtime.consoleAPICalled` & `Runtime.exceptionThrown` events into records. */
export function extractConsoleRecords(events: readonly CdpEventMessage[]): ConsoleRecord[] {
  const out: ConsoleRecord[] = [];
  for (const ev of events) {
    const p = ev.params ?? {};
    if (ev.method === 'Runtime.consoleAPICalled') {
      const args = Array.isArray(p.args) ? p.args : [];
      out.push({
        kind: 'console',
        level: String(p.type ?? 'log'),
        text: args.map(formatRemoteArg).join(' '),
        args,
        timestamp: typeof p.timestamp === 'number' ? p.timestamp : undefined,
      });
    } else if (ev.method === 'Runtime.exceptionThrown') {
      const details = p.exceptionDetails ?? {};
      out.push({
        kind: 'exception',
        level: 'error',
        text: String(details.exception?.description || details.text || 'Uncaught exception'),
        timestamp: typeof p.timestamp === 'number' ? p.timestamp : undefined,
        stackTrace: details.stackTrace,
      });
    }
  }
  return out;
}

/** Pure aggregator: summarize a V8 `.heapsnapshot` JSON string for concise agent inspection. */
export function summarizeHeapSnapshot(snapshotJson: string, topN = 15): HeapSnapshotSummary {
  const parsed = JSON.parse(snapshotJson) as {
    snapshot?: { node_count?: number; edge_count?: number; meta?: { node_fields?: string[] } };
    nodes?: number[];
    strings?: string[];
  };
  const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const strings = Array.isArray(parsed.strings) ? parsed.strings : [];
  const fields = parsed.snapshot?.meta?.node_fields ?? ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id'];
  const stride = Math.max(1, fields.length);
  const nameIdx = fields.indexOf('name');
  const sizeIdx = fields.indexOf('self_size');

  let totalSelfSize = 0;
  const byCtor = new Map<string, { count: number; selfSize: number }>();
  for (let i = 0; i + stride <= nodes.length; i += stride) {
    const nameStrIdx = nameIdx >= 0 ? nodes[i + nameIdx] : 0;
    const selfSize = sizeIdx >= 0 ? Math.max(0, nodes[i + sizeIdx] || 0) : 0;
    totalSelfSize += selfSize;
    const name = strings[nameStrIdx] || '(root)';
    if (!name || name === '(root)') continue;
    const cur = byCtor.get(name) ?? { count: 0, selfSize: 0 };
    cur.count++;
    cur.selfSize += selfSize;
    byCtor.set(name, cur);
  }

  const topConstructors = [...byCtor.entries()]
    .map(([name, info]) => ({ name, count: info.count, selfSize: info.selfSize }))
    .sort((a, b) => b.selfSize - a.selfSize || b.count - a.count)
    .slice(0, topN);

  return {
    nodeCount: parsed.snapshot?.node_count ?? Math.floor(nodes.length / stride),
    edgeCount: parsed.snapshot?.edge_count ?? 0,
    totalSelfSize,
    topConstructors,
  };
}

/** Pure aggregator: summarize a V8 `CpuProfile` into top hot functions for agents. */
export function summarizeCpuProfile(profile: CdpCpuProfile, topN = 15): CpuProfileSummary {
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const durationUs = Math.max(0, (profile?.endTime ?? 0) - (profile?.startTime ?? 0));

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const stats = new Map<number, { hitCount: number; selfUs: number }>();
  for (let i = 0; i < samples.length; i++) {
    const id = samples[i];
    const dt = deltas[i] ?? 0;
    const cur = stats.get(id) ?? { hitCount: 0, selfUs: 0 };
    cur.hitCount++;
    cur.selfUs += dt;
    stats.set(id, cur);
  }

  const topFunctions = [...stats.entries()]
    .map(([id, s]) => {
      const cf = nodeById.get(id)?.callFrame;
      return {
        functionName: cf?.functionName || '(anonymous)',
        url: cf?.url || '',
        lineNumber: typeof cf?.lineNumber === 'number' ? cf.lineNumber + 1 : 0,
        hitCount: s.hitCount,
        selfMs: Math.round((s.selfUs / 1000) * 100) / 100,
      };
    })
    .sort((a, b) => b.selfMs - a.selfMs || b.hitCount - a.hitCount)
    .slice(0, topN);

  return {
    durationMs: Math.round((durationUs / 1000) * 100) / 100,
    sampleCount: samples.length,
    topFunctions,
  };
}

export async function fetchDevToolsTargets(baseUrl: string, timeoutMs = 5000): Promise<CdpTargetDescriptor[]> {
  const res = await fetch(`${baseUrl}/json/list`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    throw new Error(`DevTools server at ${baseUrl} returned HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? (data as CdpTargetDescriptor[]) : [];
}

export async function fetchDevToolsVersion(baseUrl: string, timeoutMs = 5000): Promise<Record<string, unknown>> {
  const res = await fetch(`${baseUrl}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`DevTools server at ${baseUrl}/json/version returned HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

export async function fetchLastDevError(baseUrl: string, timeoutMs = 5000): Promise<unknown> {
  const res = await fetch(`${baseUrl}/__bake/last-error.json`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function pickDevToolsTarget(
  targets: readonly CdpTargetDescriptor[],
  requestedTarget?: string,
): CdpTargetDescriptor {
  if (targets.length === 0) {
    throw new Error('no active targets are registered on the DevTools server (is `bake dev` running?)');
  }
  if (requestedTarget) {
    const exact = targets.find((t) => t.id === requestedTarget || t.metadata?.platform === requestedTarget);
    if (!exact) {
      throw new Error(
        `target "${requestedTarget}" not found (active targets: ${targets.map((t) => t.id).join(', ')})`,
      );
    }
    return exact;
  }
  if (targets.length === 1) return targets[0];
  // Prefer native target over web when multiple are active (matching CDP server default).
  return targets.find((t) => t.id !== 'web') ?? targets[0];
}

export interface CdpClient {
  readonly events: readonly CdpEventMessage[];
  send<T = Record<string, any>>(method: string, params?: Record<string, unknown>): Promise<T>;
  onEvent(handler: (ev: CdpEventMessage) => void): () => void;
  drain(settleMs?: number): Promise<void>;
  close(): void;
}

/** Connect to a CDP WebSocket endpoint (`/inspector/debug/<target>`) using Node's native WebSocket. */
export async function connectCdpClient(wsUrl: string, options: { timeoutMs?: number } = {}): Promise<CdpClient> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error(`timed out connecting to CDP WebSocket ${wsUrl}`));
    }, timeoutMs);
    ws.addEventListener(
      'open',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    ws.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        reject(new Error(`failed to connect to CDP WebSocket ${wsUrl}`));
      },
      { once: true },
    );
  });

  let nextId = 1;
  const events: CdpEventMessage[] = [];
  const listeners = new Set<(ev: CdpEventMessage) => void>();
  const pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  ws.addEventListener('message', (rawEv) => {
    let msg: any;
    try {
      msg = JSON.parse(String(rawEv.data));
    } catch {
      return;
    }
    if (typeof msg.id === 'number' && pending.has(msg.id)) {
      const entry = pending.get(msg.id)!;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(`CDP ${msg.error.code ?? ''}: ${msg.error.message ?? 'Unknown CDP error'}`.trim()));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }
    if (typeof msg.method === 'string') {
      const ev: CdpEventMessage = { method: msg.method, params: msg.params ?? {} };
      events.push(ev);
      for (const fn of [...listeners]) {
        try {
          fn(ev);
        } catch {}
      }
    }
  });

  ws.addEventListener('close', () => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP WebSocket closed before response arrived'));
    }
  });

  return {
    events,
    send<T = Record<string, any>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP request "${method}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    onEvent(handler) {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    async drain(settleMs = 60) {
      await new Promise((r) => setTimeout(r, settleMs));
    },
    close() {
      try {
        ws.close();
      } catch {}
    },
  };
}
