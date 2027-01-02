// The two ways to keep a `filter` on web (docs/guides/shadcn.mdx#web-only-filter, #574): a rule inside
// `@supports not (-bake-native: true)`, and a `css.webOnly` line in bake.config.ts. Both pass the check of
// every target and stay in the web stylesheet.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const NATIVE = ['ios', 'android', 'mac', 'windows'];
const APPS = {
  tsx: `import './styles.css';\nexport default function App() { return <view className="dim"><text>Dim</text></view>; }`,
  tsrx: `import './styles.css';\nexport default function App() @{ <view class="dim"><text>Dim</text></view> }`,
};

function app(extension: keyof typeof APPS, css: string): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-filter-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, `src/App.${extension}`), APPS[extension]);
  writeFileSync(join(root, 'src/styles.css'), css);
  return root;
}

function bake(command: 'check' | 'build', root: string, targets: string[]) {
  const args = [join(repo, 'packages/cli/dist/bake.js'), command, '--root', root, '-t', targets.join(), '--json'];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.ok(stdout.trim().startsWith('{'), stderr + stdout);
  return { status, stdout, stderr, targets: JSON.parse(stdout).targets };
}

const cssFiles = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');

for (const extension of ['tsx', 'tsrx'] as const) {
  test(`App.${extension}: a wrapped filter passes on every target and stays on web`, () => {
    const root = app(
      extension,
      `@supports not (-bake-native: true) {\n  .dim { filter: brightness(0.95); }\n  .old { filter: sepia(1); }\n}\n`,
    );
    const checked = bake('check', root, ['web', ...NATIVE]);
    assert.equal(checked.status, 0, checked.stderr + checked.stdout);
    const built = bake('build', root, ['web']);
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const css = cssFiles(join(root, 'dist/web')).replace(/\s+/g, '');
    assert.match(css, /@supportsnot\(-bake-native:true\)\{.*\.dim\{filter:brightness\((0?\.95|95%)\)/);
  }, 180_000);
}

test('the same filter outside the wrapper is refused on every native target', () => {
  const root = app('tsx', `.dim { filter: sepia(1); }\n.old { filter: brightness(0.95); }\n`);
  const { status, targets } = bake('check', root, NATIVE);
  assert.equal(status, 1);
  for (const target of NATIVE)
    assert.deepEqual(
      targets[target].errors.map((e: any) => [e.id, e.file.replaceAll('\\', '/'), e.line]),
      [
        ['css-filter-function', 'src/styles.css', 1],
        ['css-filter-function', 'src/styles.css', 2],
      ],
    );
}, 180_000);

test('the css.webOnly line keeps a filter on web, and without it the web build is refused too', () => {
  const css = '.dim { --tw-brightness: brightness(95%); filter: var(--tw-brightness,); }\n';
  const refused = bake('build', app('tsx', css), ['web']);
  assert.equal(refused.status, 1);
  const [error] = refused.targets.web.errors;
  assert.equal(error.id, 'css-filter-function');

  const root = app('tsx', css);
  const config = { targets: ['web', ...NATIVE], css: { webOnly: ['--tw-brightness'] } };
  writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify(config)};\n`);
  const checked = bake('check', root, ['web', ...NATIVE]);
  assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  const built = bake('build', root, ['web']);
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const web = cssFiles(join(root, 'dist/web')).replace(/\s+/g, '');
  assert.match(web, /\.dim\{--tw-brightness:brightness\((0?\.95|95%)\);filter:var\(--tw-brightness,\)/);
}, 180_000);
