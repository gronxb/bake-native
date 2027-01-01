// The answers of a CSS checker for recorded inputs of --first-screens: first-screens.mjs <tool> <folder>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [tool, folder] = process.argv.slice(2);
const hash = createHash('sha256');
let screens = 0, empty = 0, files = 0;
for (const name of readdirSync(folder).sort()) {
  const out = execFileSync(tool, ['--first-screens'], { input: readFileSync(join(folder, name)), encoding: 'utf8', maxBuffer: 1 << 28 });
  const found = JSON.parse(out);
  files++; screens += found.length; empty += found.filter((each) => each.length).length;
  hash.update(JSON.stringify(found));
}
console.log(`SCREENS ${files} calls, ${screens} screens, ${empty} empty, sha256 ${hash.digest('hex')}`);
