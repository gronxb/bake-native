#!/usr/bin/env node
// Writes <run folder>/expected.json from the checkout itself, and prints it beside the numbers that were agreed.
//   node plan.mjs <checkout> <28|34> <run folder> <stage>...      exit 3: a number differs from the agreed one
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Counted at 4458bceec (main, train 49), the commit of the big run; API 28 has 98 `-native` cells and `PHONE_28`. */
export const AGREED = { e2e: { 28: 400, 34: 400 }, device: { 28: [47, 0], 34: [38, 9] }, parity5: { 28: 105, 34: 462 } };

/** What the device suite does on `api`: [passed, skipped]. */
export function deviceCounts(list, api) {
  const levels = Object.values(list).flatMap((t) => Object.values(t));
  const runs = levels.filter((l) => l === 'all' || l.includes(api)).length;
  return [runs, levels.length - runs];
}
const pairs = (json) => JSON.parse(json).pairs.filter((p) => p.target === 'android');
export const toRun = (json) => pairs(json).filter((p) => p.disposition === 'run').map((p) => ({ id: p.id, name: `${p.file} › ${p.titlePath.join(' ')}` }));
export const notToRun = (json) => pairs(json).filter((p) => p.disposition !== 'run').length;
/** The parity5 check that makes no result folder. */
const NO_CELL = 'SwiftUI is iOS / macOS only';
export const cells = (tests) => tests.filter((t) => !t.name.endsWith(NO_CELL)).map((t) => t.name.split('parity5 android: ')[1]);
/** Seven cells at 2x besides the `-native` ones on API 28 (Audit, 2026-12-26). They hide the system bars (#1209), and at
 *  the device's own density that needs a display of its own size, which Android 9 does not put in a picture. Without them no
 *  Modal, no menu over a page and no page with `vh` units would be judged there. */
export const PHONE_28 = [
  ...['codex-relay-pair', 'shadcn-dialog', 'shadcn-menu'].flatMap((name) => [`${name}-light-phone`, `${name}-dark-phone`]),
  'rn-parity-suite-modal-open-light-phone',
];
/** Red with "not judged" on API 28, for that reason: known, not a finding. */
export const NOT_JUDGED_28 = PHONE_28.slice(0, 6).map((name) => `${name}-native`);
/** On API 28 only the cells at the device's own density, and `PHONE_28`. */
export const PARITY_GREP = { 28: `^parity5 android: (.*-phone-native|${PHONE_28.join('|')})$`, 34: '^parity5 android' };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [checkout, apiText, dir, ...stages] = process.argv.slice(2);
  const api = Number(apiText);
  const e2e = join(checkout, 'tests/e2e');
  const list = (...args) => execFileSync(process.execPath, ['node_modules/e2e/dist/cli/bin.js', 'list', '--target', 'android', '--reporter', 'json', ...args],
    { cwd: e2e, encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, E2E_ANDROID_CLOUD_SESSIONS: '', E2E_ANDROID_SERIAL: process.env.E2E_ANDROID_SERIAL || 'emulator-5999' } });
  const commit = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const out = [];
  let differ = false;
  const say = (name, now, agreed) => { const same = String(now) === String(agreed); differ ||= !same; console.log(`${name}: ${now} at ${commit.slice(0, 9)}, agreed ${agreed}${same ? '' : '   <-- DIFFERENT'}`); };
  for (const name of stages) {
    const base = { name, exit: `${name}.exit`, logs: [`${name}.log`] };
    if (name === 'e2e') {
      const json = list(), tests = toRun(json);
      say('E2E', tests.length, AGREED.e2e[api]);
      if (notToRun(json)) console.log(`E2E: ${notToRun(json)} more are listed but not run`);
      out.push({ ...base, kind: 'e2e', passed: tests.length, tests, files: ['e2e-out/report.json'] });
    } else if (name === 'device') {
      const { DEVICE_TESTS } = await import(pathToFileURL(join(checkout, 'tools/android-device-tests/list.ts')).href);
      const [passed, skipped] = deviceCounts(DEVICE_TESTS, api);
      say('Device suite, passed and skipped', [passed, skipped], AGREED.device[api]);
      out.push({ ...base, kind: 'device', passed, skipped, files: ['device.log'] });
    } else if (name === 'parity5' || name === 'mini') {   // mini: two runs of one stage, phone sizes and wide ones
      const tests = toRun(list('--config', 'pipeline.android-legs.config.ts', '--grep', PARITY_GREP[api]));
      say('parity5', tests.length, AGREED.parity5[api]);
      const mini = name === 'mini' && { exit: ['parity5-phone.exit', 'parity5-wide.exit'], logs: ['parity5-phone.log', 'parity5-wide.log'], once: tests.find((t) => t.name.endsWith(NO_CELL))?.id };
      out.push({ ...base, kind: 'e2e', passed: tests.length, tests, files: mini ? ['parity5-out-phone/report.json', 'parity5-out-wide/report.json'] : ['parity5-out/report.json'], ...mini,
        cells: { dir: 'parity5-cells/android', names: cells(tests), checkout: resolve(checkout) } });
    } else if (name === 'caret') out.push({ ...base, kind: 'caret', passed: 1, files: ['caret-out/nofix.txt', 'caret-out/fix.txt'] });
    else if (name === 'bytes844') out.push({ ...base, kind: 'bytes', passed: 1, files: ['bytes844-out/before.txt', 'bytes844-out/after.txt'] });
    else if (name === 'starter') out.push({ ...base, kind: 'starter', passed: 1, files: ['starter.log'] });
    else if (name === 'bytes861') out.push({ ...base, kind: 'bytes861', passed: 1, files: ['bytes861-out/lines.txt', 'bytes861-out/result.txt', 'bytes861.log'] });
    else throw new Error(`no stage ${name}`);
  }
  writeFileSync(join(dir, 'expected.json'), JSON.stringify({ commit, api, stages: out }, null, 1));
  if (differ) process.exitCode = 3;
}
