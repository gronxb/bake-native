// list-hides-no-load.mjs <list>... : does a filled list let a build, a test, an install or a device through? Prints only the result, never a line of the list.
import { readFileSync } from 'node:fs'; import { isLoad, patternsOf } from './host-processes.mjs';
const xc = '/Applications/Xcode.app/Contents/Developer', home = '/Users/u', wt = '/Volumes/D/worktrees/a b', node = `${home}/.local/share/mise/installs/node/24.22.1/bin/node`;
const planted = {
  cargo: ['cargo test -p x', `${home}/.rustup/toolchains/stable/bin/cargo build`, `${home}/.cargo/bin/cargo test`],
  rustc: ['rustc --crate-name x', `${home}/.disk-keeper/bin/sccache ${home}/.rustup/toolchains/stable/bin/rustc --crate-name x`, '/Volumes/D/toolchains/rustup-home/toolchains/stable/bin/rustc @x'],
  xcodebuild: ['xcodebuild -scheme x', `${xc}/usr/bin/xcodebuild test`, '/Applications/Xcode-beta.app/Contents/Developer/usr/bin/xcodebuild build'],
  'swift-frontend': ['swift-frontend -c x.swift', `${xc}/Toolchains/XcodeDefault.xctoolchain/usr/bin/swift-frontend -frontend -c x`],
  'node …/vitest': [`node ${'/Volumes/D/wt'}/node_modules/vitest/vitest.mjs run`, `${node} /Volumes/D/wt/node_modules/.bin/vitest run`],
  'pnpm install': ['pnpm install', `node ${home}/.local/share/mise/installs/pnpm/bin/pnpm.cjs install`, '/opt/homebrew/bin/pnpm install'],
  'adb install': ['adb -s x install a.apk', `${home}/Library/Android/sdk/platform-tools/adb install-multiple a.apk`],
  // as `ps` prints it on this machine: the name alone, then the path of the device
  'a second launchd_sim': [`launchd_sim ${home}/Library/Developer/CoreSimulator/Devices/X/data/var/run/launchd_bootstrap.plist`],
};
// Its full path has a space in it, so isLoad cannot read the name. No list may let it through: then it marks at least.
const spaced = '/Library/Developer/CoreSimulator/Volumes/V/Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 26.4.simruntime/Contents/Resources/RuntimeRoot/sbin/launchd_sim x';
let bad = 0;
for (const list of process.argv.slice(2)) {
  const patterns = patternsOf(readFileSync(list, 'utf8')); let seen = 0;
  for (const [name, lines] of Object.entries(planted)) { const missed = lines.filter((l) => !isLoad(l, patterns.some((p) => p.test(l)))); if (missed.length) { bad = 1; console.log(`NOT SEEN: ${name}: ${missed.join(' | ')}`); } else seen++; }
  if (patterns.some((p) => p.test(spaced))) { bad = 1; console.log('LET THROUGH: launchd_sim with its full path'); }
  console.log(`${seen} of ${Object.keys(planted).length} seen`);
}
process.exitCode = bad;
