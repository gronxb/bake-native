// colours.mjs <clone> <picture> : its size and how many colours it has. Exit 1 for one colour.
import { readFileSync } from 'node:fs'; import { join } from 'node:path'; import { createRequire } from 'node:module';
const { PNG } = createRequire(join(process.argv[2], 'node_modules/.pnpm/pngjs@7.0.0/node_modules/pngjs/'))('pngjs');
const p = PNG.sync.read(readFileSync(process.argv[3])), seen = new Map(); for (let i = 0; i < p.data.length; i += 4) { const c = p.data.readUInt32BE(i); seen.set(c, (seen.get(c) ?? 0) + 1); }
console.log(`${p.width}x${p.height}, ${seen.size} colours, the most common one fills ${((100 * Math.max(...seen.values())) / (p.width * p.height)).toFixed(1)} %`); process.exit(seen.size > 1 ? 0 : 1);
