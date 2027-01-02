// differ.mjs <head.jsonl> <parent.jsonl> <head out> <parent out>: the pages whose new page is drawn differently at the two commits, or whose containers have another width.
import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
const [h, p, ho, po] = process.argv.slice(2), lines = (f) => createInterface({ input: createReadStream(f) })[Symbol.asyncIterator]();
const a = lines(h), b = lines(p), A = createWriteStream(ho), B = createWriteStream(po); let all = 0, differ = 0, panics = [0, 0];
for (;;) { const [x, y] = [await a.next(), await b.next()]; if (x.done || y.done) break; all++; const m = JSON.parse(x.value), n = JSON.parse(y.value);
  if (!m.page) panics[0]++; if (!n.page) panics[1]++; if (!m.page || !n.page) continue; if (m.seed !== n.seed) throw new Error('another seed');
  const shown = (r) => JSON.stringify([r.page.fresh.map(({ id, all, high }) => [id, all, high]), r.page.boxes?.match(/^\d+|(?<= \| )\d+|c(?:None|Some\(\([^,]*)/g)]); if (shown(m) !== shown(n)) { differ++; A.write(x.value + '\n'); B.write(y.value + '\n'); } }
A.end(); B.end(); console.log({ pages: all, panics, differ });
