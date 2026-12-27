// What does the baked frame of a lazy route hold whose loader stays a promise?
// node probe.mjs <repo with packages/cli/dist built from the PR head> <bake_headless> <empty work folder>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
const [repo, headless, work] = process.argv.slice(2).map((p) => resolve(p));
for (const p of [join(repo, 'packages/cli/dist/bake.js'), headless]) if (!existsSync(p)) throw new Error('missing ' + p);
if (existsSync(work) && readdirSync(work).length) throw new Error('the work folder is not empty: ' + work);
const cases = {
  // Control: the loader is lowered, so the frame must hold the text.
  direct: ["lazy: () => import('./About')", 'export default function About()'],
  promise: ["lazy: () => import('./About').then((m) => ({ default: m.About }))", 'export function About()'],
};
for (const [name, [options, about]] of Object.entries(cases)) {
  const root = join(work, name);
  const files = {
    'package.json': JSON.stringify({ name: 'lazy-frame', type: 'module',
      dependencies: { '@bake-native/react': '*', '@bake-native/react-router': '*', '@bake-native/screens': '*', react: '*' } }),
    'bake.config.ts': "export default { targets: ['mac'], resumable: false };\n",
    'src/App.tsx': `import { createRouter, route, RouterProvider } from '@bake-native/react-router';
const Home = () => <text>Home ready</text>;
const router = createRouter([route('/', { component: Home }), route('/about', { ${options} })]);
export default function App() { return <RouterProvider router={router} />; }
`,
    'src/About.tsx': `${about} { return <text>About ready</text>; }\n`,
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const b = spawnSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'mac', '--json'],
    { encoding: 'utf8', cwd: repo, maxBuffer: 32 << 20 });
  const mac = (() => { try { return JSON.parse(b.stdout).targets.mac; } catch { return null; } })();
  console.log(`== ${name}: build exit ${b.status}`, JSON.stringify({ errors: mac?.errors, warnings: mac?.warnings }));
  if (b.status !== 0) { console.log(b.stderr.slice(-1500)); continue; }
  const dist = join(root, 'dist/mac');
  const frame = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8')).screens?.['/about'];
  console.log('frame of /about:', JSON.stringify(frame), frame?.file ? statSync(join(dist, frame.file)).size + ' bytes' : 'none');
  const h = spawnSync(headless, ['--bundle', join(dist, 'app.hbc'), '--screen', '/about'], { encoding: 'utf8' });
  if (h.status !== 0) { console.log('headless exit', h.status, h.stderr.slice(-1500)); continue; }
  const { bakedLoaded, frame0Texts, viewsCreatedOnAdopt, chunksLoaded } = JSON.parse(h.stdout);
  console.log(JSON.stringify({ bakedLoaded, frame0Texts, viewsCreatedOnAdopt, chunksLoaded }));
}
