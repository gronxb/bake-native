// node bench-mini/build-apps.ts <out>   Called by build-list-order.sh. Builds the measured apps of both sides from ONE
// checkout: first with the sources of BASE, then with the head's. `<out>/apps/<base|head>/<react|octane>`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildApps, renderers, repo } from '../tests/e2e/list-order/app.ts';

const BASE = '4458bceecc5e00120bbf2459e07d189b61fe8a65';
const files = ['packages/core/src', 'packages/react/src', 'packages/octane/src'];
if (!process.argv[2]) throw new Error('usage: node build-apps.ts <out>');
const apps = join(resolve(process.argv[2]), 'apps');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const work = join(repo, 'tests/e2e/.out');
mkdirSync(work, { recursive: true });

async function build(side: string) {
  const old = new Set(readdirSync(work));
  const built = await buildApps(repo, 40);
  const made = readdirSync(work).filter((name) => name.startsWith('list-order-') && !old.has(name));
  if (made.length !== 1) throw new Error(`${made.length} new app folders, not 1`);
  rmSync(join(apps, side), { recursive: true, force: true });
  for (const renderer of renderers)
    cpSync(join(work, made[0]!, renderer, 'dist/web'), join(apps, side, renderer), { recursive: true });
  await built.close();
}
const hash = (dir: string) => {
  const sum = createHash('sha256');
  for (const name of (readdirSync(dir, { recursive: true }) as string[]).sort())
    if (/\.(js|css|html)$/.test(name)) sum.update(name).update(readFileSync(join(dir, name)));
  return sum.digest('hex').slice(0, 16);
};

if (git('status', '--porcelain')) throw new Error('the checkout has changes: nothing was built');
git('checkout', '-q', BASE, '--', ...files);
try {
  await build('base');
} finally {
  git('checkout', '-q', 'HEAD', '--', ...files);
}
await build('head');
if (git('status', '--porcelain')) throw new Error('the checkout has changes after the build');
for (const renderer of renderers) {
  const [base, head] = ['base', 'head'].map((side) => join(apps, side, renderer));
  if (!existsSync(join(base!, 'index.html')) || !existsSync(join(head!, 'index.html')))
    throw new Error('no index.html');
  console.log(`${renderer}: base ${hash(base!)}, head ${hash(head!)}`);
  if (hash(base!) === hash(head!)) throw new Error(`${renderer}: both sides are the same app`);
}
