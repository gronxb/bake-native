/**
 * Deterministic local HTTP server for the 20-screen Baked `fetch()` comparison.
 *
 * Serves identical JSON catalog responses with a configurable simulated API RTT
 * (`DEMO_RTT_MS`, default 700ms) so both Bake Native and React Native hit the exact
 * same endpoint over USB (`adb reverse tcp:4173 tcp:4173`) with zero Wi-Fi jitter.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.DEMO_PORT || 4173);
const RTT_MS = Number(process.env.DEMO_RTT_MS || 700);
const TOTAL_SKUS = Number(process.env.DEMO_TOTAL_SKUS || 72000);

const CATALOG_ITEMS = [
  { id: 'drop-1', title: 'Ceramic Oak Pour-Over', maker: 'Studio Koto', price: 68, stock: 'In stock (14)', low: false },
  { id: 'drop-2', title: 'Stoneware Linen Vessel', maker: 'Atelier Nori', price: 94, stock: 'In stock (9)', low: false },
  { id: 'drop-3', title: 'Brushed Brass Task Lamp', maker: 'Foundry 04', price: 185, stock: 'Low stock (3)', low: true },
  { id: 'drop-4', title: 'Walnut Serving Tray', maker: 'Timber & Co', price: 72, stock: 'In stock (22)', low: false },
  { id: 'drop-5', title: 'Merino Ribbed Throw', maker: 'Loom North', price: 140, stock: 'In stock (11)', low: false },
  { id: 'drop-6', title: 'Smoked Glass Carafe', maker: 'Kiln Works', price: 56, stock: 'In stock (18)', low: false },
];

let seq = 0;

const server = createServer((req, res) => {
  const hrStart = process.hrtime.bigint();
  const url = req.url || '/';

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rttMs: RTT_MS }));
    return;
  }

  if (url === '/api/catalog' || url.startsWith('/api/catalog?')) {
    const reqId = ++seq;
    const respond = () => {
      const elapsedMs = Number(process.hrtime.bigint() - hrStart) / 1e6;
      const body = JSON.stringify({
        reqId,
        bannerTitle: 'Spring Studio Drop',
        bannerSub: `Live prices synced · ${TOTAL_SKUS.toLocaleString('en-US')} SKUs indexed`,
        rttMs: RTT_MS,
        items: CATALOG_ITEMS,
      });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
      console.log(
        JSON.stringify({
          event: 'catalog_served',
          reqId,
          serverDelayMs: Number(elapsedMs.toFixed(2)),
          userAgent: req.headers['user-agent'] || '',
        }),
      );
    };
    if (RTT_MS > 0) setTimeout(respond, RTT_MS);
    else respond();
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not_found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[large20-fetch] listening on http://127.0.0.1:${PORT} (RTT=${RTT_MS}ms)`);
});
