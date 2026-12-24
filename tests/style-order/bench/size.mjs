// node tests/style-order/bench/size.mjs <old checkout> <new checkout> <out.json>
// Gzip bytes of a small release app. Both checkouts need the packages installed and the CLI built. No quiet machine needed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { begin, save } from './stats.mjs';

const [old, next, file] = process.argv.slice(2);
const BODY = `<View style={styles.card}><Text style={{ fontSize: 16 + n, color: 'red' }}>Hi</Text></View>`;
const app = (name) => `import { useState } from '${name}';
import { StyleSheet, Text, View } from '@bake-native/${name}';
const styles = StyleSheet.create({ card: { padding: 8, flexDirection: 'row' } });
export ${name === 'react' ? 'default ' : ''}function App() ${name === 'react' ? '' : '@'}{ const [n] = useState(0); ${name === 'react' ? `return ${BODY};` : BODY} }
`;
function size(repo, name, target) {
  const root = path.join(repo, `.size-763-${name}`);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"size","private":true,"type":"module"}');
    fs.writeFileSync(path.join(root, 'src', name === 'react' ? 'App.tsx' : 'App.tsrx'), app(name));
    const out = path.join(root, 'out');
    const args = [
      path.join(repo, 'packages/cli/dist/bake.js'),
      'build',
      '--root',
      root,
      '--target',
      target,
      '--out',
      out,
    ];
    const run = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1e8 });
    if (run.status !== 0) throw new Error(`${name} ${target}: ${run.stdout}${run.stderr}`);
    // The app's code: bytecode on native, script on the web.
    const kind = target === 'web' ? '.js' : '.hbc';
    const files = fs.readdirSync(out, { recursive: true }).filter((f) => path.extname(f) === kind);
    if (files.length === 0) throw new Error(`${name} ${target}: no ${kind} file`);
    return files.reduce((sum, f) => sum + zlib.gzipSync(fs.readFileSync(path.join(out, f))).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const about = begin(file, old, next, 0);
const data = {};
console.log('| Bundle | old | new | new - old |\n| --- | --- | --- | --- |');
for (const name of ['react', 'octane'])
  for (const target of ['ios', 'android', 'web']) {
    const [a, b] = [size(old, name, target), size(next, name, target)];
    data[`${name}, ${target}`] = { old: a, new: b };
    console.log(`| ${name}, ${target} | ${a} | ${b} | ${b - a} |`);
  }
save(file, about, data);
