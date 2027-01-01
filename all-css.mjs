// The output of a CSS checker for every stylesheet and <style> of the repository: all-css.mjs <tool>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const files = execFileSync('git', ['ls-files', '-z', '*.css', '*.tsrx', '*.html'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const sources = files.flatMap((file) => {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.css')) return [{ file, line: 1, css: text }];
  return [...text.matchAll(/<style[^>]*>([^]*?)<\/style>/g)].map((m) => ({ file, line: 1, css: m[1] }));
});
const run = (args, input) => execFileSync(process.argv[2], args, { input, encoding: 'utf8', maxBuffer: 1 << 30 });
const hash = createHash('sha256');
let found = 0, refused = 0;
for (const target of ['ios', 'android', 'macos', 'windows'])
  for (const one of sources) {
    let out;
    try { out = run([], JSON.stringify({ target, sources: [one] })); found += JSON.parse(out).length; } catch (e) { out = 'error ' + e.stderr; refused++; }
    hash.update(out);
  }
for (const one of sources) hash.update(run(['--font-faces'], one.css));
hash.update(run(['--supported-features'])).update(run(['--version']));
console.log(`ALLCSS ${sources.length} sheets, ${found} findings, ${refused} errors, sha256 ${hash.digest('hex')}`);
