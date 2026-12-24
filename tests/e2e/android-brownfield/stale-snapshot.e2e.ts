import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'e2e';
import { test } from '../android/fixtures.ts';
import { staleSource } from '../first-frame/stale-fixture.ts';
import { bundleFrame } from '../support/bundle-frame.ts';
import { CATALOG, PKG, apk, pushBundle, repo } from './host.ts';

test(
  'android brownfield: a rejected snapshot mounts the new bundle with Perf Monitor enabled',
  {
    platforms: ['android'],
    timeout: 600000,
    video: 'off',
  },
  async ({ adb, screen }) => {
    const out = join(repo, 'tests/e2e/.out');
    mkdirSync(out, { recursive: true });
    const work = mkdtempSync(join(out, 'android-stale-'));
    const name = 'stale-snapshot';
    const remote = `/sdcard/Android/data/${PKG}/files/e2e/${name}`;
    try {
      const app = staleSource(join(work, 'app'));
      const build = () =>
        execFileSync(
          process.execPath,
          [join(repo, 'packages/cli/dist/bake.js'), 'build', '--target', 'android', '--root', app],
          { cwd: repo, stdio: 'inherit' },
        );
      const source = join(app, 'src/App.tsrx');
      const after = readFileSync(source, 'utf8');
      writeFileSync(source, after.replace("const DEFAULT_DEMO = 'stats';", "const DEFAULT_DEMO = 'starter';"));
      build();
      const dist = join(app, 'dist/android');
      const bakedFile = bundleFrame(dist);
      if (!bakedFile) throw new Error(`${dist}: manifest.json names no first-screen snapshot`);
      const frame = join(work, 'starter.baked');
      copyFileSync(join(dist, bakedFile), frame);
      writeFileSync(source, after);
      build();
      copyFileSync(frame, join(dist, bakedFile));

      await adb.install(apk());
      const bundle = await pushBundle(adb, dist, name);
      await adb.shell(`am force-stop ${PKG}`);
      await adb.shell(`am start -n ${CATALOG} --es open ${name} --es bundle ${bundle} --ez BakePerfMonitor true`);
      await expect(screen.getByText('Ridership')).toBeVisible();
      // The old monitor had a pending sampler after the rejected root was freed. Leave the
      // replacement screen alive through multiple sample intervals.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await expect(screen.getByText('Ridership')).toBeVisible();
      const pid = (await adb.shell(`pidof ${PKG}`)).trim();
      const log = (await adb.raw(['logcat', '-d', '--pid', pid, '-s', 'BakeNative'])).toString('utf8');
      expect(log).toContain('first_screen failed');
      expect(log).toContain('sent with the hydration');
    } finally {
      await adb.shell(`am force-stop ${PKG}`);
      await adb.shell(`rm -rf ${remote}`);
      rmSync(work, { recursive: true, force: true });
    }
  },
);
