import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '../android/fixtures.ts';
import {
  HOST_VARIANTS,
  SKIP,
  compare,
  expectedLines,
  formatLine,
  hostSliders,
  sliderProblems,
} from '../parity5/a11y-hosts.ts';
import { makeVariant, out, repo } from '../parity5/variants.ts';
import { androidLines, openSheet, parseUiautomator, providerVisibility, rangeProblems } from './android-tree.ts';

// a11y on the Android host (pipeline.android-legs.config.ts on this machine's emulator,
// pipeline.android-legs-pc.config.ts for the PC's): the AccessibilityNodeInfo tree the host builds from the
// core's semantic tree (what TalkBack reads: `uiautomator dump`) must hold the core's roles, names
// and reading order (`inspect a11y`, which the parity5 host writes with its own provider tree).
//
// Per variant both sides become the same list of lines, `depth role "name"`, in reading order:
// expected = the core tree projected through the host's documented mapping (native/rust/schema/
// README.md, "Platform mapping"; parity5/a11y-hosts.ts, shared with macOS and iOS), actual = the
// uiautomator dump below the provider's host view (a11y/android-tree.ts). The lists must be equal,
// the provider's RangeInfo must be the core's range, and the sliders' values must agree.
// An open `<dialog>` sheet is its own window, the one uiautomator dumps: its provider (rooted at the
// dialog node) against the dialog's subtree.
//
// The variants run in the parity5 test host (Parity5Activity, `--ez a11y true`). A variant whose
// dist/android is missing is built here first (A11Y_BUILD=1 rebuilds every one), as the old
// `a11y-hosts.ts --platform android --build` did; the APK comes from
// `node tests/e2e/parity5/build.ts --targets web,android`.
// Artifacts: .e2e/a11y/android/<variant>/ (core.json, provider.json, uiautomator.xml,
// expected.txt, actual.txt, diff.txt).
//   A11Y_ONLY=app-todo   only these variants (comma separated)

const here = dirname(fileURLToPath(import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');
const only = process.env.A11Y_ONLY?.split(',').filter(Boolean);
const variants = only ?? HOST_VARIANTS.filter((v: string) => !SKIP.android?.includes(v));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Builds the variant for android (baked) unless it is built. */
function build(variant: string) {
  const root = join(out, 'variants', variant);
  if (!process.env.A11Y_BUILD && existsSync(join(root, 'dist/android/app.hbc'))) return;
  makeVariant(variant);
  // bake build bakes with the host Hermes; BAKE_HERMES_ARTIFACTS may be the Android one.
  const { BAKE_HERMES_ARTIFACTS: _a, ...env } = process.env;
  const hermesc = process.env.BAKE_HERMESC ? ['--hermesc', process.env.BAKE_HERMESC] : [];
  execFileSync('node', [bake, 'build', '--root', root, '--target', 'android', ...hermesc], {
    stdio: 'inherit',
    cwd: repo,
    env,
  });
}

for (const variant of variants) {
  test(
    `a11y android: ${variant}`,
    { platforms: ['android'], timeout: 300000, video: 'off' },
    async ({ adb, p5 }: any) => {
      const dir = join(here, '../.e2e/a11y/android', variant);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      build(variant);
      // The AVD's own display (the old runner never changed it).
      await p5.setDisplay({ display: null, density: null });
      await adb.fontScale(1);
      const bundle = await p5.pushBundle(variant, { area: 'bake-a11y' });
      const o = `bake-a11y/out/${variant}`;
      await adb.runAs('com.bakenative.demo', `rm -rf files/${o}`);
      await p5.stop();
      await p5.start({ bundle, out: o, scheme: 'light', hold: false, a11y: true });
      const d = await p5.waitFile(o, 'a11y.json', 40000);
      await pause(800);
      await adb.shell('uiautomator dump /sdcard/bake-a11y.xml');
      const xml = await adb.shell('cat /sdcard/bake-a11y.xml');
      writeFileSync(join(dir, 'uiautomator.xml'), xml);
      writeFileSync(join(dir, 'provider.json'), JSON.stringify(d.host, null, 2));
      writeFileSync(join(dir, 'core.json'), JSON.stringify(d.core, null, 2));
      const tree = parseUiautomator(xml);
      const dialog = openSheet(d.core.root);
      const provider = dialog ? d.host.sheets?.[0] : d.host;
      if (!provider) throw new Error('a sheet is open but the host reports no sheet provider');
      const actual = androidLines(tree, provider);
      const expected = expectedLines(
        dialog ? { children: [dialog] } : d.core.root,
        'android',
        providerVisibility(provider),
      );
      const r = compare(expected, actual, 'android');
      const ranges = rangeProblems(d.core.root, provider);
      if (ranges.checked)
        console.log(`[a11y android] ${variant}: ${ranges.checked} virtual range node(s) carry the core's RangeInfo`);
      for (const p of ranges.problems) r.diff.push(`! ${p}`);
      for (const p of sliderProblems(d.core.root, hostSliders('android', tree))) r.diff.push(`! ${p}`);
      if (r.diff.some((l: string) => l.startsWith('! '))) r.ok = false;
      writeFileSync(join(dir, 'expected.txt'), expected.map(formatLine).join('\n') + '\n');
      writeFileSync(join(dir, 'actual.txt'), actual.map(formatLine).join('\n') + '\n');
      writeFileSync(join(dir, 'diff.txt'), r.diff.join('\n') + '\n');
      const bad = r.diff.filter((l: string) => !l.startsWith('  ') && !l.startsWith('? '));
      console.log(
        `[a11y android] ${variant}: ${expected.length} elements${r.ok ? '' : `, ${bad.length} differing lines`}`,
      );
      if (!r.ok)
        throw new Error(
          `a11y android ${variant}: ${bad.length} differing lines (${join(dir, 'diff.txt')})\n${bad.slice(0, 20).join('\n')}`,
        );
    },
  );
}
