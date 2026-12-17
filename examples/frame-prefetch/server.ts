import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface PrefetchTestServer {
  url: string;
  hits: () => number;
  waitForHits: (count: number, timeoutMs?: number) => Promise<void>;
  close: () => void;
}

export async function startPrefetchServer(host = '127.0.0.1'): Promise<PrefetchTestServer> {
  let feedHits = 0;
  const waiters: Array<{ target: number; resolve: () => void }> = [];

  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'accept, authorization, content-type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/api/feed') {
      feedHits += 1;
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (feedHits >= waiters[i].target) {
          waiters[i].resolve();
          waiters.splice(i, 1);
        }
      }
      const body = JSON.stringify({
        title: 'Frame-0 Feed Ready',
        version: feedHits,
        items: ['Zero-API prefetch', 'Single-shot claim', 'Fresh refetch'],
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    url: `http://${host}:${addr.port}`,
    hits: () => feedHits,
    waitForHits: (target: number, timeoutMs = 8000) => {
      if (feedHits >= target) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for ${target} /api/feed hit(s) (got ${feedHits})`));
        }, timeoutMs);
        waiters.push({
          target,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        });
      });
    },
    close: () => {
      server.close();
    },
  };
}
