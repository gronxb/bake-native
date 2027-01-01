// What the CLI prints for an app in a folder with a short name. node shortprobe.mjs <repo>
import { spawnSync } from 'node:child_process'; import { mkdirSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs'; import { join } from 'node:path'; import { tmpdir } from 'node:os';
const repo = process.argv[2], bake = join(repo, 'packages/cli/dist/bake.js');
const app = (root, body) => { mkdirSync(join(root, 'src'), { recursive: true }); symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction'); writeFileSync(join(root, 'src/App.tsx'), `import './styles.css';\nexport const App = () => <view className="a">${body}</view>;\n`); writeFileSync(join(root, 'src/styles.css'), body.includes('div') ? '.a { display: table }\n.a > view { color: red }\n' : '.a { color: red }\n'); return root; };
const base = join(tmpdir(), 'short-probe'); console.log('temp', tmpdir(), '->', realpathSync.native(tmpdir()));
const bad = app(join(base, 'bad'), '<div />'), good = app(join(base, 'good'), '<text>a</text>'), really = app(join(realpathSync.native(tmpdir()), 'short-probe', 'really~1'), '<div />');
const show = (name, args, cwd = repo) => { const r = spawnSync(process.execPath, [bake, ...args], { cwd, encoding: 'utf8', timeout: 60000 }); console.log(`=== ${name}: exit ${r.status}\n${(r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim() && !/prefer </.test(l)).map((l) => l.slice(0, 260)).join('\n')}`); };
show('check --root short', ['check', '--root', bad, '-t', 'web']); show('check, folder is cwd', ['check', '-t', 'web'], bad); show('really~1', ['check', '--root', really, '-t', 'web']);
show('build web --root short', ['build', '--root', good, '-t', 'web']); show('build web, folder is cwd', ['build', '-t', 'web'], good);
show('dev --root short', ['dev', '--root', bad, '-t', 'web', '--json', '--once', '--port', '0']);
show('check, no folder', ['check', '--root', join(base, 'gone~1'), '-t', 'web']); show('dev, no folder', ['dev', '--root', join(base, 'gone~1'), '-t', 'web', '--once']); show('aot, no folder', ['check', '--aot', '--root', join(base, 'gone~1')]);
