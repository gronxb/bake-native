// Test only, for #477, never merge. Drives the probe screens on an Android emulator and prints one line per case.
//
//   node tests/477-device-check/run.ts --serial emulator-5560 --build head|main [--renderer react|octane]
//        [--only T1,T7] [--by-hand] [--out <local folder for images>]
//
// E2E_ADB_SERVER_SOCKET names another adb server, as in the E2E runs. README.md has the cases.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  formatScales,
  isEmulator,
  NORMAL_SCALES,
  readAnimationScales,
  withAnimationScales,
} from '../e2e/support/animation-scale.ts';
import { adbShell } from '../e2e/support/device-motion.ts';
import { type Control, type Fill, fillOf, find, parseControls } from './screen.ts';

const { values: args } = parseArgs({
  options: {
    serial: { type: 'string' },
    build: { type: 'string' },
    renderer: { type: 'string' },
    only: { type: 'string' },
    'by-hand': { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});
if (args.build !== 'head' && args.build !== 'main')
  throw new Error('--build head or --build main: which app is installed');
const build = args.build;
const serial = args.serial ?? '';
const server = process.env.E2E_ADB_SERVER_SOCKET || undefined;
const shell = adbShell(serial, server);
if (!isEmulator(shell))
  throw new Error(`${serial} is not an emulator. This script clears the app and never runs on a phone.`);

const APP = 'com.bakenative.examples.brownfield';
const LABEL = {
  info: 'Info (no onPress)',
  dismiss: 'Dismiss',
  trigger: 'Open modal',
  field: 'Key field',
  close: 'Close',
  other: 'Other',
} as const;
type Id = keyof typeof LABEL;
const REST_MS = 1500;
const DUMP = '/data/local/tmp/probe-477.xml';

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const capture = (...options: string[]): Buffer =>
  execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', ...options], {
    maxBuffer: 256 << 20,
    timeout: 30_000,
    env: { ...process.env, ...(server ? { ADB_SERVER_SOCKET: server } : {}) },
  });

function controls(): Control[] {
  try {
    return parseControls(shell(`rm -f ${DUMP}; uiautomator dump ${DUMP} >/dev/null; cat ${DUMP}; rm -f ${DUMP}`));
  } catch {
    return []; // The screen moved during the dump. The caller asks again.
  }
}
const at = (all: Control[], id: Id) => find(all, id, id === 'info' && !find(all, id, LABEL.info) ? 'Info' : LABEL[id]);
const says = (all: Control[], text: string) => all.some((control) => control.label === text);

/** Waits until `ready` holds for what is on the screen. */
async function until(what: string, ready: (all: Control[]) => boolean, timeout = 15_000): Promise<Control[]> {
  for (const end = Date.now() + timeout; ;) {
    const all = controls();
    if (ready(all)) return all;
    if (Date.now() > end)
      throw new Error(
        `${what} did not happen. On the screen: ${all
          .map((c) => c.label)
          .filter(Boolean)
          .join(' | ')}`,
      );
    await sleep(250);
  }
}
const shows = (id: Id, timeout?: number) => until(`"${LABEL[id]}" on the screen`, (all) => !!at(all, id), timeout);

async function tap(id: Id) {
  await shows(id);
  await sleep(REST_MS); // An animation can still move it.
  const { box } = at(await shows(id), id)!;
  shell(`input tap ${Math.round((box.left + box.right) / 2)} ${Math.round((box.top + box.bottom) / 2)}`);
}
const key = (code: 'KEYCODE_ESCAPE' | 'KEYCODE_BACK' | 'KEYCODE_ENTER') => shell(`input keyevent ${code}`);

function launch(screen: string) {
  shell(`pm clear ${APP}`);
  shell(`am start -W -S -n ${APP}/.CatalogActivity --es open ${screen}`);
}
async function openSecond() {
  await tap('dismiss');
  await tap('trigger');
  await shows('close');
}
async function typeInField() {
  await tap('dismiss');
  await tap('field');
  await sleep(REST_MS);
  shell('input text a');
  await until('the letter in the field', (all) => says(all, 'typed: a'));
}

type Rings = Partial<Record<Id, Fill>>;
interface Case {
  steps: () => Promise<unknown>;
  head: Rings;
  main: Rings;
  /** The line of the page after a close request. */
  text?: string;
  screen?: string;
  byHand?: boolean;
  /** A key that this Android may not hand over: then the case has no answer. */
  mayNotArrive?: Id;
}
const CASES: Record<string, Case> = {
  // The field's own ring shows on both builds. Without it, "grey" proves nothing.
  C1: { steps: typeInField, head: { field: 'green', trigger: 'grey' }, main: { field: 'green', trigger: 'grey' } },
  T1: {
    steps: () => shows('info'),
    head: { info: 'green', dismiss: 'grey' },
    main: { info: 'grey', dismiss: 'grey' },
  },
  T2: {
    steps: () => tap('dismiss').then(() => shows('trigger')),
    head: { trigger: 'grey' },
    main: { trigger: 'grey' },
  },
  T3: { steps: openSecond, head: { close: 'grey' }, main: { close: 'grey' } },
  T4: {
    steps: () =>
      openSecond()
        .then(() => tap('close'))
        .then(() => shows('trigger')),
    text: 'close requests: 0',
    head: { trigger: 'grey' },
    main: { trigger: 'grey' },
  },
  T5: {
    steps: async () => {
      await openSecond();
      await sleep(REST_MS);
      key('KEYCODE_ESCAPE');
      await shows('trigger', 5000);
    },
    mayNotArrive: 'close',
    text: 'close requests: 1',
    head: { trigger: 'green' },
    main: { trigger: 'grey' },
  },
  T6: {
    steps: async () => {
      await openSecond();
      await sleep(REST_MS);
      key('KEYCODE_BACK');
      await shows('trigger');
    },
    text: 'close requests: 1',
    head: { trigger: 'grey' },
    main: { trigger: 'grey' },
  },
  T7: {
    steps: async () => {
      await typeInField();
      key('KEYCODE_ENTER');
      await shows('close');
    },
    head: { close: 'green' },
    main: { close: 'grey' },
  },
  T7s: {
    byHand: true,
    steps: async () => {
      await tap('dismiss');
      await tap('field');
      console.log('     now tap "a" and then Enter on the keyboard on the screen (120 s)');
      await shows('close', 120_000);
    },
    head: { close: 'green' },
    main: { close: 'grey' },
  },
  V1: {
    screen: 'probe-477-view',
    steps: () => shows('info'),
    head: { info: 'green', other: 'grey' },
    main: { info: 'grey', other: 'grey' },
  },
};

const only = args.only?.split(',');
for (const name of only ?? []) if (!CASES[name]) throw new Error(`no case ${name}: ${Object.keys(CASES).join(', ')}`);
const names = Object.keys(CASES).filter((name) => only?.includes(name) ?? args['by-hand'] === !!CASES[name].byHand);
const renderers = args.renderer ? [args.renderer] : ['react', 'octane'];
for (const renderer of renderers)
  if (!['react', 'octane'].includes(renderer)) throw new Error(`no renderer ${renderer}`);
if (args.out) mkdirSync(args.out, { recursive: true });

async function run(name: string, renderer: string): Promise<string> {
  const { screen = 'probe-477', steps, text, mayNotArrive, [build]: rings } = CASES[name];
  launch(`${renderer}/${screen}`);
  try {
    await steps();
  } catch (error) {
    if (mayNotArrive && at(controls(), mayNotArrive)) return 'NO ANSWER  the key did not close the modal';
    throw error;
  }
  await sleep(REST_MS);
  const wanted = Object.entries(rings) as [Id, Fill][];
  const all = await until('the end state', (now) => wanted.every(([id]) => at(now, id)));
  const raw = capture();
  if (args.out) writeFileSync(join(args.out, `${build}-${renderer}-${name}.png`), capture('-p'));
  const seen = wanted.map(([id, want]) => ({ id, want, got: fillOf(raw, at(all, id)!) }));
  const line = seen.map(({ id, got }) => `${id}=${got}`).join(' ');
  if (text && !says(all, text)) return `FAIL       ${line}, and "${text}" is not on the page`;
  const wrong = seen.filter(({ want, got }) => want !== got);
  return wrong.length
    ? `FAIL       ${line}, wanted ${wrong.map(({ id, want }) => `${id}=${want}`).join(' ')}`
    : `PASS       ${line}`;
}

console.log(`build ${build}, API ${shell('getprop ro.build.version.sdk').trim()}, ${serial}`);
console.log(`app   ${shell(`sha256sum $(pm path ${APP} | head -1 | cut -d: -f2)`).trim()}`);
console.log(`animation scales before: ${formatScales(readAnimationScales(shell))}`);
let bad = 0;
try {
  await withAnimationScales(shell, NORMAL_SCALES, async () => {
    console.log(`animation scales in the run: ${formatScales(readAnimationScales(shell))}`);
    for (const renderer of renderers) {
      for (const name of names) {
        const result = await run(name, renderer).catch((error: Error) => `ERROR      ${error.message}`);
        if (!/^(PASS|NO ANSWER)/.test(result)) bad++;
        console.log(`${renderer.padEnd(6)} ${name.padEnd(3)} ${result}`);
      }
    }
  });
} finally {
  console.log(`animation scales after: ${formatScales(readAnimationScales(shell))}`);
}
process.exitCode = bad ? 1 : 0;
