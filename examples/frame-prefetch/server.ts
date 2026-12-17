import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface PrefetchTestServer {
  url: string;
  hits: () => number;
  postHits: () => number;
  lastPostBody: () => string;
  waitForHits: (count: number, timeoutMs?: number) => Promise<void>;
  waitForPostHits: (count: number, timeoutMs?: number) => Promise<void>;
  close: () => void;
}

export async function startPrefetchServer(advertisedHost = '127.0.0.1'): Promise<PrefetchTestServer> {
  let feedHits = 0;
  let queryHits = 0;
  let lastQueryBody = '';
  const feedWaiters: Array<{ target: number; resolve: () => void }> = [];
  const queryWaiters: Array<{ target: number; resolve: () => void }> = [];

  const notify = (waiters: Array<{ target: number; resolve: () => void }>, current: number) => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (current >= waiters[i].target) {
        waiters[i].resolve();
        waiters.splice(i, 1);
      }
    }
  };

  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'accept, authorization, content-type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/feed') {
      feedHits += 1;
      notify(feedWaiters, feedHits);
      const body = JSON.stringify({
        title: 'Frame-0 Feed Ready',
        version: feedHits,
        items: ['Zero-API prefetch', 'Single-shot claim', 'Fresh refetch'],
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/query') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        lastQueryBody = raw;
        let topic = 'unknown';
        try {
          const parsed = JSON.parse(raw) as { topic?: string };
          if (typeof parsed.topic === 'string') topic = parsed.topic;
        } catch {}
        queryHits += 1;
        notify(queryWaiters, queryHits);
        const body = JSON.stringify({
          title: 'POST Query Ready',
          topic,
          version: queryHits,
          items: [`Topic: ${topic}`, 'POST JSON body prefetch', 'Single-shot claim'],
        });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(body);
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  // Bind 0.0.0.0 whenever the advertised client host is not plain loopback (e.g. Android emulator 10.0.2.2 or LAN IP).
  const bindHost = advertisedHost === '127.0.0.1' || advertisedHost === 'localhost' ? '127.0.0.1' : '0.0.0.0';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, bindHost, () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const makeWaiter =
    (getCount: () => number, waiters: Array<{ target: number; resolve: () => void }>, label: string) =>
    (target: number, timeoutMs = 8000) => {
      if (getCount() >= target) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for ${target} ${label} hit(s) (got ${getCount()})`));
        }, timeoutMs);
        waiters.push({
          target,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        });
      });
    };
  return {
    url: `http://${advertisedHost}:${addr.port}`,
    hits: () => feedHits,
    postHits: () => queryHits,
    lastPostBody: () => lastQueryBody,
    waitForHits: makeWaiter(() => feedHits, feedWaiters, '/api/feed'),
    waitForPostHits: makeWaiter(() => queryHits, queryWaiters, '/api/query'),
    close: () => {
      server.close();
      server.closeAllConnections?.();
    },
  };
}
