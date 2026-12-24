// Shows once, on a device, which accessibility states reach Android (`uiautomator dump`, what
// TalkBack reads). Not a test: it prints one line per element and fails only when its setup does.
//
//   node tests/e2e/parity5/build.ts --targets android --variants app-starter   (the APK, once)
//   ANDROID_SERIAL=<serial> node tests/e2e/parity5/probes/a11y-state-gaps.ts [--out <dir>]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAdb } from '@bake-native/testing/adb';
import { defaultHermesc } from '../../../../packages/cli/dist/internal.js';
import { parseUiautomator } from '../../a11y/android-tree.ts';
import { parity5Host } from '../android-host.ts';
import { makeVariant, out, repo } from '../variants.ts';

const CASES = [
  ['checkbox-true', 'role="checkbox" aria-checked="true"'],
  ['checkbox-false', 'role="checkbox" aria-checked="false"'],
  ['checkbox-mixed', 'role="checkbox" aria-checked="mixed"'],
  ['pressed-true', 'role="button" aria-pressed="true"'],
  ['pressed-false', 'role="button" aria-pressed="false"'],
  ['pressed-mixed', 'role="button" aria-pressed="mixed"'],
  ['plain', 'role="button"'],
  ['option-selected', 'role="option" aria-selected="true"'],
  ['option', 'role="option" aria-selected="false"'],
];
const SOURCE = `export function App() @{
  <view accessibilityRole="main" style={{ paddingTop: 40, gap: 8 }}>
${CASES.map(([id, attributes]) => `    <pressable ${attributes} testID="${id}" onPress={() => {}} style={{ height: 40 }}>${id}</pressable>`).join('\n')}
  </view>
}
`;

const argument = process.argv.indexOf('--out');
const dir = resolve(argument > 0 ? process.argv[argument + 1] : join(repo, 'tests/e2e/.e2e/a11y-state-gaps'));
mkdirSync(dir, { recursive: true });

const root = makeVariant('app-starter');
writeFileSync(join(root, 'src/App.tsrx'), `import './parity5-freeze.js';\n${SOURCE}`);
const { BAKE_HERMES_ARTIFACTS: _artifacts, ...env } = process.env;
const hermesc = process.env.BAKE_HERMESC ?? defaultHermesc();
execFileSync(
  'node',
  [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'android', ...(hermesc ? ['--hermesc', hermesc] : [])],
  { cwd: repo, env, stdio: 'inherit' },
);
if (!existsSync(join(out, 'variants/app-starter/dist/android/app.hbc'))) throw new Error('SETUP: no app.hbc');
if (process.argv.includes('--build-only')) process.exit(0);

const adb = createAdb({ serial: process.env.ANDROID_SERIAL });
const host = parity5Host(adb);
console.log(await host.install());
const bundle = await host.pushBundle('app-starter', { area: 'bake-a11y', name: 'state-gaps' });
await host.stop();
await host.start({ bundle, out: 'bake-a11y/out/state-gaps', scheme: 'light', hold: false });

type Node = ReturnType<typeof parseUiautomator>[number];
const flat = (nodes: Node[]): Node[] => nodes.flatMap((node) => [node, ...flat(node.children)]);
let nodes: Node[] = [];
for (let attempt = 0; attempt < 20 && !nodes.some((node) => node.id === 'plain'); attempt++) {
  await new Promise((done) => setTimeout(done, 1000));
  await adb.shell('uiautomator dump /sdcard/bake-a11y.xml');
  const xml = await adb.shell('cat /sdcard/bake-a11y.xml');
  writeFileSync(join(dir, 'uiautomator.xml'), xml);
  nodes = flat(parseUiautomator(xml));
}
const lines = CASES.map(([id]) => {
  const node = nodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`SETUP: ${id} is not in the dump (${dir})`);
  return `A11Y-GAP ${id}: class=${node.class} checkable=${node.checkable} checked=${node.checked} selected=${node.selected}`;
});
// The two states that must be right, or the screen is not what this script thinks it is.
if (!/checkable=true checked=true/.test(lines[0]) || !/checkable=true checked=false/.test(lines[1]))
  throw new Error(`SETUP: a plain checkbox is wrong\n${lines.join('\n')}`);
const text = `${await host.os()}\n${lines.join('\n')}\n`;
writeFileSync(join(dir, 'result.txt'), text);
console.log(text);
