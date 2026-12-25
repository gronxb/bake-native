import { once } from 'node:events';
import { type RequestListener, createServer } from 'node:http';

async function listen(host: string, handle: RequestListener) {
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    req.resume();
    handle(req, res);
  });
  server.listen(0, host);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  return { url: `http://${host}:${address.port}`, close: () => server.close() };
}

/** `first` answers `/<status>` with that redirect to `second`. Each keeps the requests it saw. */
export async function redirectServers(host: string) {
  const first: string[] = [];
  const second: string[] = [];
  const target = await listen(host, (req, res) => {
    second.push(`${req.method} ${req.url}`);
    res.end('second address');
  });
  const source = await listen(host, (req, res) => {
    first.push(`${req.method} ${req.url}`);
    res.writeHead(Number(req.url?.slice(1)), { Location: `${target.url}/landing` }).end();
  });
  return {
    url: source.url,
    first,
    second,
    close: () => {
      source.close();
      target.close();
    },
  };
}
