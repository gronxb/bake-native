// What a build says about the app's own native views (`bake view new`): a view it shows needs an
// implementation on the target, and the bundle names each shown view for the host it runs in.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseCheck, RUNTIME_PROVIDES } from '../../packages/compiler/dist/index.js';
import { describe, test } from 'vitest';
import { app, bake, missingTool } from './custom-view-app.ts';

for (const renderer of ['react', 'octane'] as const)
  describe(renderer, () => {
    test('a shown view without an implementation for the target is an error at its use', async (t) => {
      const missing = missingTool();
      if (missing) return t.skip(missing);
      const { root, file, line } = await app(renderer);
      const { status, stdout, stderr } = bake('check', '--root', root, '--target', 'android,windows,web');
      const output = stdout + stderr;
      assert.equal(status, 1, output);
      for (const target of ['android', 'windows', 'web'])
        assert.match(output, new RegExp(`${file}:${line}\\b.*Swatch.*${target}.*view-swatch`), target);
      assert.doesNotMatch(output, /view-dial|view-unused/, 'a view that is not shown is no error');
    });

    test('the bundle requires each shown view, and an older host refuses it', async (t) => {
      const missing = missingTool();
      if (missing) return t.skip(missing);
      const { root, signature } = await app(renderer);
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
