// The check for an empty first screen (rule first-screen-empty) in a new app with Tailwind, with the stylesheet and the
// config that the starter has.
//   pnpm exec vitest run tests/fail-closed/first-screen-starter.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { createApp } from '../../packages/create-bake-app/src/create.ts';
import { RENDERERS, type BakeRenderer } from '../../packages/create-bake-app/src/templates.ts';

const repo = join(import.meta.dirname, '../..');

/** The errors of `bake build` for a starter that shows `body`, with `css` after its stylesheet. */
function errorsOf(renderer: BakeRenderer, body: string, css: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'bake-first-screen-starter-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const root = join(dir, 'app');
  createApp({ dir: root, name: 'sample', renderer, template: 'shadcn', targets: ['ios'] });
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '@tailwindcss'), { recursive: true });
  const link = (from: string, name: string) =>
    symlinkSync(realpathSync(join(from, name)), join(modules, name), 'junction');
  for (const name of readdirSync(join(repo, 'node_modules')))
    if (!['tailwindcss', '@tailwindcss', '.bin'].includes(name)) link(join(repo, 'node_modules'), name);
  for (const name of ['tailwindcss', '@tailwindcss/postcss'])
    link(join(repo, 'examples/react-shadcn-base/node_modules'), name);
  const [file, open, close] = renderer === 'react' ? ['App.tsx', '{ return ', '; }'] : ['App.tsrx', '@{ ', ' }'];
  writeFileSync(
    join(root, 'src', file),
    `import './styles.css';\nimport { TextInput, View } from '@bake-native/${renderer}';\nexport default function App() ${open}${body}${close}\n`,
  );
  appendFileSync(join(root, 'src/styles.css'), css);
  const args = [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'ios', '--json'];
  // Vitest's `test` would make Tailwind write CSS that no `bake` command of an app sees.
  const { NODE_ENV: _, ...env } = process.env;
  return new Promise((done, fail) =>
    execFile(process.execPath, args, { cwd: root, env, maxBuffer: 16 << 20 }, (_, out, err) => {
      try {
        done((JSON.parse(out).targets.ios.errors ?? []).map((error: any) => `${error.id ?? ''} ${error.message}`));
      } catch {
        fail(new Error(`no JSON report:\n${out}\n${err}`));
      }
    }),
  );
}

test.each(RENDERERS)(
  '%s: an empty screen of a starter with Tailwind is refused',
  async (renderer) => {
    // One build at a time: a busy machine has few processors left.
    const empty = await errorsOf(renderer, '<View />', '');
    const field = await errorsOf(
      renderer,
      '<View><TextInput autoFocus /></View>',
      '.focused:focus { outline: 2px solid red }',
    );
    // Something in the page can have the focus.
    const inside = await errorsOf(renderer, '<View />', 'body:focus-within { outline: 2px solid red }');
    assert.equal(empty.length, 1, empty.join('\n'));
    assert.match(empty[0]!, /^first-screen-empty no visible first frame on ios/);
    assert.deepEqual([field, inside], [[], []]);
  },
  120_000,
);
