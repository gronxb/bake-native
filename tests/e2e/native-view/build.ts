// Builds what pipeline.native-view.config.ts runs: examples/native-view for the web (dist/web) and, on a
// Mac, the macOS example app (examples/mac) assembled with this example's bundle and its generated
// registration package (.bake/native/mac: BakeNativeAppModules with the app's own Swatch view), in
// tests/e2e/.e2e/native-view-mac (examples/mac itself is not touched).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const app = join(repo, 'examples/native-view');
const bake = (args) =>
  execFileSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { stdio: 'inherit', cwd: repo });
bake(['build', '--target', 'web', '--root', app]);
if (process.platform === 'darwin') {
  bake(['build', '--target', 'mac', '--root', app]);
  const host = join(repo, 'tests/e2e/.e2e/native-view-mac');
  rmSync(join(host, 'Sources'), { recursive: true, force: true });
  mkdirSync(join(host, 'Sources/MacApp/Bundle'), { recursive: true });
  cpSync(join(repo, 'examples/mac/Sources/MacApp/App.swift'), join(host, 'Sources/MacApp/App.swift'));
  // app.baked only with --bake (the first screen without JS); the host runs without it.
  for (const f of ['app.hbc', 'app.baked', 'app.css', 'manifest.json']) {
    if (existsSync(join(app, 'dist/mac', f))) cpSync(join(app, 'dist/mac', f), join(host, 'Sources/MacApp/Bundle', f));
  }
  const pkg = readFileSync(join(repo, 'examples/mac/Package.swift'), 'utf8')
    .replace('path: "../.."', `path: ${JSON.stringify(repo)}`)
    .replace('path: "AppModules"', `path: ${JSON.stringify(join(app, '.bake/native/mac'))}`);
  writeFileSync(join(host, 'Package.swift'), pkg);
  execFileSync(join(repo, 'examples/mac/package-app.sh'), [host, 'debug'], { stdio: 'inherit' });
}
