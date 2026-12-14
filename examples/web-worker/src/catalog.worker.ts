import { buildCatalog, computeHashBatch, searchCatalog, type CatalogHit } from './catalog-engine';

export type WorkerRequest =
  | { type: 'search'; id: number; query: string; weights: Uint32Array }
  | { type: 'hash'; id: number; seed: string; rounds: number }
  | { type: 'spin'; id: number };

export type WorkerResponse =
  | { type: 'ready'; count: number; workerName: string }
  | {
      type: 'search-result';
      id: number;
      totalMatches: number;
      checksum: string;
      topHits: CatalogHit[];
      buckets: Uint32Array;
      durationMs: number;
    }
  | { type: 'hash-result'; id: number; rounds: number; digest: string; durationMs: number }
  | { type: 'spinning'; id: number };

const catalog = buildCatalog();

const readyMessage: WorkerResponse = {
  type: 'ready',
  count: catalog.length,
  workerName: self.name || 'catalog-worker',
};
self.postMessage(readyMessage);

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'search') {
    const start = performance.now();
    const result = searchCatalog(catalog, msg.query, msg.weights);
    const durationMs = Math.round((performance.now() - start) * 10) / 10;
    const response: WorkerResponse = {
      type: 'search-result',
      id: msg.id,
      totalMatches: result.totalMatches,
      checksum: result.checksum,
      topHits: result.topHits,
      buckets: result.buckets,
      durationMs,
    };
    self.postMessage(response, [result.buckets.buffer]);
    return;
  }

  if (msg.type === 'hash') {
    const start = performance.now();
    const digest = computeHashBatch(msg.seed, msg.rounds);
    const durationMs = Math.round((performance.now() - start) * 10) / 10;
    const response: WorkerResponse = {
      type: 'hash-result',
      id: msg.id,
      rounds: msg.rounds,
      digest,
      durationMs,
    };
    self.postMessage(response);
    return;
  }

  if (msg.type === 'spin') {
    const ack: WorkerResponse = { type: 'spinning', id: msg.id };
    self.postMessage(ack);
    // Tight CPU loop interrupted cleanly by `worker.terminate()` on the main thread.
    let acc = (msg.id ^ 0x9e3779b9) >>> 0;
    while (true) {
      acc = (Math.imul(acc, 1664525) + 1013904223) >>> 0;
      if (acc === 0xdeadbeef && msg.id < 0) break;
    }
  }
};
