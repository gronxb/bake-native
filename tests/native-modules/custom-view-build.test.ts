// What a build says about the app's own native views (`bake view new`): a view it shows needs an
// implementation on the target, and the bundle names each shown view for the host it runs in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readViewSpec } from '../../packages/codegen/dist/index.js';
import { releaseCheck, RUNTIME_PROVIDES } from '../../packages/compiler/dist/index.js';
import { describe, onTestFinished, test } from 'vitest';
import { defaultHermesc, nativeTool } from '../../packages/cli/dist/internal.js';

const repo = resolve(import.meta.dirname, '../..');
const bake = (...args: string[]) =>
  spawnSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { encoding: 'utf8' });

/** Why this machine cannot build an app, or null. */
function missingTool(): string | null {
  const hermesc = defaultHermesc();
  if (!hermesc || !existsSync(hermesc)) return 'hermesc is not built (pnpm hermes, or BAKE_HERMESC)';
  try {
    nativeTool('bake-css-lint');
    return null;
  } catch (error) {
    return String(error);
  }
}

const screen = (guarded: string) => `<View>
    <Swatch text="shown" />
    ${guarded}
  </View>`;
const REACT_SCREEN = screen(`{import.meta.env.BAKE_TARGET === 'ios' ? <Dial text="iOS only" /> : null}`);
const OCTANE_SCREEN = screen(`@if (import.meta.env.BAKE_TARGET === 'ios') { <Dial text="iOS only" /> }`);

/** An app whose three views are written for iOS only: one shown, one behind an iOS check, one never shown. */
function app(renderer: 'react' | 'octane') {
  const root = mkdtempSync(join(tmpdir(), 'bake-view-build-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const config = (...targets: string[]) =>
    writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify({ renderer, targets })};\n`);
  config('ios');
  mkdirSync(join(root, 'src'));
  const file = renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx';
  const text = `import { View } from '@bake-native/${renderer}';
import { Swatch } from '../native/swatch';
import { Dial } from '../native/dial';
import { Unused } from '../native/unused';
export const Later = () => ${renderer === 'react' ? '<Unused text="never" />' : '@{ <Unused text="never" /> }'};
export function App() ${renderer === 'react' ? `{ return ${REACT_SCREEN}; }` : `@{ ${OCTANE_SCREEN} }`}
`;
  writeFileSync(join(root, file), text);
  for (const name of ['Swatch', 'Dial', 'Unused']) {
    const made = bake('view', 'new', name, '--root', root);
    assert.equal(made.status, 0, made.stderr);
  }
  // The other targets came after the views, so the views have only their Swift files.
  config('ios', 'android', 'windows', 'web');
  const signature = (name: string) => {
    const spec = join(root, 'native', name.toLowerCase(), `${name}.native.ts`);
    return readViewSpec(readFileSync(spec, 'utf8'), spec).signature;
  };
  const line = text.split('\n').findIndex((l) => l.includes('<Swatch')) + 1;
  return { root, file, line, signature };
}

for (const renderer of ['react', 'octane'] as const)
  describe(renderer, () => {
    test('a shown view without an implementation for the target is an error at its use', (t) => {
      const missing = missingTool();
      if (missing) return t.skip(missing);
      const { root, file, line } = app(renderer);
      for (const target of ['android', 'windows', 'web']) {
        const { status, stdout, stderr } = bake('check', '--root', root, '--target', target);
        const output = stdout + stderr;
        assert.equal(status, 1, `${target}: ${output}`);
        assert.match(output, new RegExp(`${file}:${line}\\b.*Swatch.*${target}.*view-swatch`), target);
        assert.doesNotMatch(output, /view-dial|view-unused/, `${target}: a view that is not shown is no error`);
      }
    });

    test('the bundle requires each shown view, and an older host refuses it', (t) => {
      const missing = missingTool();
      if (missing) return t.skip(missing);
      const { root, signature } = app(renderer);
      const { status, stdout, stderr } = bake('build', '--root', root, '--target', 'ios');
      assert.equal(status, 0, stdout + stderr);
      const bundle = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
      const views = { Dial: signature('Dial'), Swatch: signature('Swatch') };
      assert.deepEqual(bundle.requires.views, views);

      const host = (own: Record<string, string>) =>
        releaseCheck(bundle, {
          provides: { runtime: RUNTIME_PROVIDES, hermesBytecode: bundle.hermesBytecode, views: own },
        });
      assert.deepEqual(host(views), { ok: true, reasons: [] });
      const old = host({ Dial: views.Dial });
      assert.equal(old.ok, false);
      assert.match(old.reasons.join('\n'), new RegExp(`Swatch.*${views.Swatch}`), 'names the view and its signature');
      const changed = host({ ...views, Swatch: '0000000000000000' });
      assert.match(changed.reasons.join('\n'), new RegExp(`Swatch.*${views.Swatch}.*0000000000000000`));
    });
  });
