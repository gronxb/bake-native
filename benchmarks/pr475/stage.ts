// Run from each clean comparison checkout. Files are staged for the native hosts, never committed.
import { copyFileSync, cpSync, existsSync, mkdirSync, constants, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { env, exec, revisions } from './run.ts';

const [platform, mode] = process.argv.slice(2);
if (!['ios', 'android'].includes(platform) || !['start', 'probe'].includes(mode)) {
  throw Error('usage: node stage.ts ios|android start|probe');
}
const sha = exec('git', 'rev-parse', 'HEAD');
const arm = Object.entries(revisions).find(([, value]) => value === sha)?.[0];
if (!arm || exec('git', 'status', '--porcelain', '-uno')) throw Error('use a clean base or head checkout');
const bench = import.meta.dirname;
const cli = resolve('packages/cli/dist/bake.js');
if (!existsSync(cli)) throw Error('build this checkout’s JS packages first');
const android = platform === 'android';
const assets = resolve(
  android ? 'native/android/bakenative-demo/src/main/assets/bundles' : 'benchmarks/ios-device/BenchAssets',
);
if (existsSync(assets)) throw Error('use a fresh staging directory: ' + assets);
function patch(name: string, include?: string) {
  exec('git', 'apply', ...(include ? ['--include=' + include] : []), join(bench, name + '.patch'));
}
function node(cwd: string, ...args: string[]) {
  execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
}

if (android) patch('hosts', 'native/android/*');
else if (mode === 'probe') patch('hosts', 'benchmarks/ios-device/*');
if (mode === 'probe') {
  patch(arm);
  patch('ticks');
  copyFileSync(join(bench, 'batch.js'), 'packages/core/src/batch475.js', constants.COPYFILE_EXCL);
  node('.', 'tools/bench-build.ts', '--out', join(assets, 'native'), '--hermesc', env('BAKE_HERMESC'));
  if (!existsSync(join(assets, 'native/app.hbc'))) throw Error('missing native HBC');
}
for (const renderer of ['react', 'octane']) {
  const example = resolve(renderer === 'react' ? 'examples/norrow/react' : 'examples/norrow');
  const cwd = mode === 'probe' ? join(example, 'pr475') : example;
  if (mode === 'probe') {
    // Resolve the same workspace renderer and compiler as Norrow without editing its entry.
    mkdirSync(cwd);
    mkdirSync(join(cwd, 'src'));
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'pr475-' + renderer, private: true, type: 'module' }),
    );
    const entry = renderer === 'react' ? 'App.tsx' : 'App.tsrx';
    copyFileSync(join(bench, 'fixtures', renderer + '.ts'), join(cwd, 'src', entry));
    copyFileSync(join(bench, 'fixtures/bake.config.ts'), join(cwd, 'bake.config.ts'));
  }
  node(cwd, cli, 'build', '--target', platform);
  const dest = join(assets, renderer + (mode === 'probe' ? '-batch' : '-norrow'));
  cpSync(join(cwd, 'dist', platform), dest, { recursive: true });
  if (!existsSync(join(dest, 'app.hbc'))) throw Error('missing HBC: ' + dest);
}
console.log({ sha, mode, assets });
