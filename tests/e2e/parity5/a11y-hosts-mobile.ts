// a11y-hosts.ts, iOS leg: the iOS simulator (agent-device snapshot of the brownfield app:
// XCUITest's accessibility snapshot, what VoiceOver reads). It also reads the core's semantic
// tree from the app (`inspect a11y`) to compute the expected lines. (Android: the e2e test
// tests/e2e/a11y/android.e2e.ts, with tests/e2e/a11y/android-tree.ts.)
//
// iOS needs the brownfield app built with the variants (`--build`: build-octane.sh with the
// variants, xcodebuild, simctl install) on --device <udid>.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentDevice } from '../agent-device-runner.ts';
import { iosAppPath, iosBuildArguments, iosHooksConfiguration } from '../ios-configuration.ts';
import { makeVariant, out, repo } from './variants.ts';

const here = dirname(fileURLToPath(import.meta.url));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const bake = join(repo, 'packages/cli/dist/bake.js');
const run = (cmd, args, o = {}) =>
  execFileSync(cmd, args, {
    stdio: ['ignore', 'pipe', 'inherit'],
    cwd: repo,
    maxBuffer: 64 << 20,
    encoding: 'utf8',
    ...o,
  });
const runAgentDevice = (args, o = {}) =>
  agentDevice(args, { stdio: ['ignore', 'pipe', 'inherit'], cwd: repo, maxBuffer: 64 << 20, encoding: 'utf8', ...o });

async function waitFor(what, get, ms = 30000, poll = 200) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = get();
    if (v) return v;
    await pause(poll);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const readJSON = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------------------------
// iOS

const BUNDLE = 'com.bakenative.examples.brownfield';
let iosBuilt = false;

/** Builds the brownfield app with `variants` and installs it on `udid`. */
export function iosBuild(udid, variants) {
  const configuration = iosHooksConfiguration();
  const roots = variants.map((v) => [v, makeVariant(v)]);
  const list = roots.map(([v, root]) => `${v}|${root}|a11y ${v}|a11y test variant`).join('\n');
  run(join(repo, 'examples/ios-brownfield/build-octane.sh'), [], {
    stdio: 'inherit',
    env: { ...process.env, BAKE_EXAMPLES: list, HERMESC: process.env.BAKE_HERMESC ?? '' },
  });
  const derived = join(out, '../ios-a11y-build');
  run(
    'xcodebuild',
    [
      '-quiet',
      '-project',
      join(repo, 'examples/ios-brownfield/iOSBrownfield.xcodeproj'),
      '-scheme',
      'iOSBrownfield',
      ...iosBuildArguments(derived, configuration),
      '-destination',
      `platform=iOS Simulator,id=${udid}`,
      'build',
    ],
    { stdio: 'inherit' },
  );
  if (!process.env.A11Y_NO_INSTALL)
    run('xcrun', ['simctl', 'install', udid, iosAppPath(derived, configuration)], {
      stdio: 'inherit',
    });
}

/** agent-device's raw iOS snapshot (XCUITest's accessibility snapshot) -> lines: the elements
 *  inside the Octane page view (BakeNativeUIView), then those of each presented `<dialog>` sheet
 *  (SheetContainer), in reading order, by XCUIElement type; a container (BakeAxContainer, an
 *  Other) is a line of its own and its elements are one level deeper. XCUITest reports no
 *  traits, so a heading is StaticText; wrapper views of hosted SwiftUI controls (unlabeled
 *  Other) are not elements. */
export function iosLines(nodes) {
  const at = nodes.findIndex((n) => n.role === 'BakeNativeKit.BakeNativeUIView');
  if (at < 0) throw new Error('agent-device snapshot: no BakeNativeUIView (the page) in the app');
  const sheets = nodes.map((n, i) => (n.role === 'BakeNativeKit.SheetContainer' ? i : -1)).filter((i) => i >= 0);
  const lines = [];
  for (const i of [at, ...sheets]) linesBelow(nodes, i, lines);
  return lines;
}

const KIND = {
  StaticText: 'text',
  Button: 'button',
  Link: 'link',
  TextField: 'textField',
  SearchField: 'textField',
  SecureTextField: 'textField',
  TextView: 'textField',
  Slider: 'adjustable',
  Stepper: 'adjustable',
  Toggle: 'switch',
  Switch: 'switch',
  CheckBox: 'checkbox',
  Image: 'image',
  ProgressIndicator: 'progress',
  ActivityIndicator: 'progress',
  PopUpButton: 'popUpButton',
  DatePicker: 'datePicker',
  ColorWell: 'colorWell',
};

/** Roles that UIKit has no trait for: the host spells them into the value. */
const SPELLED: readonly (readonly [RegExp, string])[] = [
  [/^checkbox, /, 'checkbox'],
  [/^radio button, /, 'radio'],
  [/^menu item\b/, 'menuitem'],
];

/** An element of the semantic tree's containers (`BakeAxContainer`, reported as Other). */
const isContainer = (n) => /BakeAxContainer$/.test(n.role ?? '');

function linesBelow(nodes, at, lines) {
  const base = nodes[at].depth;
  const open = []; // snapshot depths of the containers we are in
  let skipBelow = Infinity;
  for (const n of nodes.slice(at + 1)) {
    if (n.depth <= base) break;
    if (n.depth > skipBelow) continue;
    skipBelow = Infinity;
    while (open.length && open.at(-1) >= n.depth) open.pop();
    if (isContainer(n)) {
      lines.push({ depth: open.length, role: 'container', name: clean(n.label ?? ''), id: n.identifier ?? '' });
      open.push(n.depth);
      continue;
    }
    // A SwiftUI control without an element type of its own (a Gauge) is a labeled node; so is
    // a semantic leaf whose traits have none (`.updatesFrequently`: an ARIA progressbar / meter).
    const spelled = n.type === 'Other' ? SPELLED.find(([value]) => value.test(n.value ?? ''))?.[1] : undefined;
    const kind =
      spelled ??
      KIND[n.type] ??
      (n.type === 'Other' && n.role === 'SwiftUI.AccessibilityNode' && clean(n.label)
        ? 'control'
        : n.type === 'Other' && /BakeAxElement$/.test(n.role ?? '')
          ? 'progress'
          : null);
    if (!kind) continue;
    lines.push({ depth: open.length, role: kind, name: clean(n.label ?? ''), id: n.identifier ?? '' });
    skipBelow = n.depth; // an element's own parts (a picker's title) are not page elements
  }
}

export async function iosDump(variant, dir, { opt, flag, variants }) {
  const udid = opt('--device');
  if (!udid) throw new Error('--device <udid> is required for ios');
  if (flag('--build') && !iosBuilt) {
    // (Not an import of a11y-hosts.ts: its top-level await is still pending here.)
    iosBuild(udid, variants);
    iosBuilt = true;
  }
  const docs = join(run('xcrun', ['simctl', 'get_app_container', udid, BUNDLE, 'data']).trim(), 'Documents');
  for (const f of ['bake-e2e.json', 'bake-e2e-a11y.json']) rmSync(join(docs, f), { force: true });
  runAgentDevice([
    'open',
    BUNDLE,
    '--udid',
    udid,
    '--relaunch',
    '--launch-args',
    '-BakeE2EOpen',
    '--launch-args',
    variant,
    '--launch-args',
    '-BakeHydration',
    '--launch-args',
    'load',
    '--session',
    'bake-a11y',
  ]);
  await waitFor(
    'adoption',
    () => {
      const s = readJSON(join(docs, 'bake-e2e.json'));
      return s && ['adopted', 'mounted', 'remounted'].includes(s.phase) ? s : null;
    },
    60000,
  );
  await pause(1200);
  run('xcrun', ['simctl', 'spawn', udid, 'notifyutil', '-p', 'com.bakenative.e2e.a11y']);
  const d = await waitFor('the a11y dump', () => readJSON(join(docs, 'bake-e2e-a11y.json')), 15000);
  const snap = JSON.parse(runAgentDevice(['snapshot', '--json', '--raw', '--session', 'bake-a11y', '--udid', udid]));
  writeFileSync(join(dir, 'snapshot.json'), JSON.stringify(snap, null, 2));
  return { core: d.core, host: { snapshot: snap, inProcess: d.host }, actual: iosLines(snapshotNodes(snap)) };
}

/** The element list of an agent-device snapshot (JSON), page elements only (inside the app
 *  window, below the navigation bar). */
export function snapshotNodes(snap) {
  const data = snap.data ?? snap;
  const nodes = data.nodes ?? data.elements ?? data.snapshot?.nodes ?? [];
  return nodes;
}

export function iosClose(udid) {
  try {
    runAgentDevice(['close', '--session', 'bake-a11y', '--udid', udid]);
  } catch {
    /* not open */
  }
}
