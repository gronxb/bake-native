#!/usr/bin/env node
// Expected against actual for one big run, and every red test with its failing line.
//   node counts.mjs <run folder>      reads <run folder>/expected.json; exit 0 only when every stage is as expected
// expected.json: { "commit": "...", "api": 34, "stages": [ {
//   "name": "e2e", "kind": "e2e" | "device" | "starter" | "caret" | "bytes" | "bytes861",
//   "passed": 374, "skipped": 0,            // what has to come out
//   "tests": [{ "id", "name" }, ...],       // optional, kind e2e: what has to run, from `e2e list`
//   "cells": { "dir": "...", "names": [...], "checkout": "..." }, // parity5: the result folders, and where its judge is (parity4.mjs)
//   "files": ["e2e-out/report.json"],       // kind e2e: one report per part; device and starter: one log
//   "once": "<id>",                          // optional: this test may be in two reports and counts once
//   "exit": "e2e.exit" } ] }                // the exit code of the command; a list when there were several runs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeOf, parityReport, readCells } from './parity4.mjs';

const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replaceAll('\r', '');
const oneLine = (s) => plain(s).split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, 400);

/** The runner's report.json files of one stage. A test outside the selection is not counted. */
export function readE2e(reports, once) {
  const out = { passed: 0, failed: 0, skipped: 0, notRun: 0, red: [], skips: [], ran: [], names: new Map(), status: new Map(), commits: new Set(), notes: [] };
  for (const { run } of reports) {
    out.commits.add(run.vcs?.commit);
    if (run.vcs?.dirty) out.notes.push('the checkout had local changes');
    for (const e of run.errors ?? []) out.notes.push(`runner error: ${oneLine(e.message ?? JSON.stringify(e))}`);
    for (const r of run.results) {
      if (r.targetId !== 'android') { if (r.status !== 'skipped') out.notes.push(`${r.testId}: ran on ${r.targetId}`); continue; }
      if (r.skip?.cause === 'filtered' || r.skip?.cause === 'platform-unavailable') continue;
      const id = decodeURIComponent(r.testId);
      if (r.id === once && r.status === 'passed' && out.ran.includes(r.id)) continue;
      out.ran.push(r.id);
      out.names.set(r.id, id);
      out.status.set(r.id, r.status);
      const last = r.attempts?.at(-1);
      if (r.attempts?.length > 1) out.notes.push(`${id}: ${r.attempts.length} attempts, 1 allowed`);
      if (r.status === 'passed') out.passed++;
      else if (r.status === 'skipped') { out.skipped++; out.skips.push(`${id}: ${r.skip?.reason ?? 'no reason'}`); }
      else if (r.status === 'failed' || r.status === 'flaky') {
        out.failed++;
        const e = last?.error;
        const at = e?.source ? ` (${e.source.file}:${e.source.line})` : '';
        out.red.push(`${id}${at}: ${e ? oneLine(e.message) : r.status}`);
      } else { out.notRun++; out.red.push(`${id}: ${r.status}`); }
    }
  }
  return out;
}

/** The output of tools/android-device-tests/run.ts. */
export function readDevice(text) {
  const out = { passed: 0, failed: 0, skipped: 0, notRun: 0, red: [], skips: [], ran: [], commits: new Set(), notes: [] };
  const lines = plain(text).split('\n');
  for (const l of lines) {
    const m = /^(passed|failed|skipped) +([A-Z]\w+\.\w+)(?:: (.*))?$/.exec(l);
    if (m) { out[m[1]]++; out.ran.push(m[2]); if (m[1] === 'skipped') out.skips.push(`${m[2]}: ${m[3]}`); }
    const c = /^commit ([0-9a-f]{40})( with local changes)?$/.exec(l);
    if (c) { out.commits.add(c[1]); if (c[2]) out.notes.push('the checkout had local changes'); }
    if (l.startsWith('✗ ')) { out.red.push(l.slice(2)); if (l.endsWith(': did not run')) out.notRun++; }
  }
  const sum = lines.map((l) => /^(\d+) passed, (\d+) failed, (\d+) skipped;/.exec(l)).find(Boolean);
  if (!sum) out.notes.push('no summary line, so the run did not end');
  else if (+sum[1] !== out.passed || +sum[2] !== out.failed || +sum[3] !== out.skipped) out.notes.push(`its own summary says ${sum[0]}`);
  return out;
}

/** The raw output of `am instrument -r`: test name -> { ok, message }. */
export function readInstrument(text) {
  const tests = new Map();
  let f = {};
  for (const l of plain(text).split('\n')) {
    const m = /^INSTRUMENTATION_STATUS: (test|stack)=(.*)$/.exec(l);
    if (m) f[m[1]] = m[2];
    const c = /^INSTRUMENTATION_STATUS_CODE: (-?\d+)$/.exec(l)?.[1];
    if (c === undefined) continue;
    if (c !== '1') tests.set(f.test, { ok: c === '0', message: f.stack ?? '' });
    f = {};
  }
  return tests;
}

const CARET_RED = 'aKeyInAFieldHigherThanTheRoomAboveTheKeyboard';
const CARET_TEXT = 'the caret line has to end above the keyboard and stay there';
/** #844: without the fix exactly one red for the right reason, with it three green. files: [nofix, fix]. */
export function caretProblems(nofix, fix) {
  const a = readInstrument(nofix), b = readInstrument(fix), out = [];
  if (a.size !== 3) out.push(`without the fix ${a.size} tests ran, expected 3`);
  if (b.size !== 3) out.push(`with the fix ${b.size} tests ran, expected 3`);
  const red = a.get(CARET_RED);
  if (!red) out.push(`PROVES NOTHING: ${CARET_RED} did not run without the fix`);
  else if (red.ok) out.push(`PROVES NOTHING: ${CARET_RED} is green without the fix`);
  else if (!red.message.includes(CARET_TEXT)) out.push(`PROVES NOTHING: ${CARET_RED} is red for another reason: ${oneLine(red.message)}`);
  for (const [t, r] of a) if (t !== CARET_RED && !r.ok) out.push(`red without the fix, no fault of #858: ${t}: ${oneLine(r.message)}`);
  for (const [t, r] of b) if (!r.ok) out.push(`red WITH the fix: ${t}: ${oneLine(r.message)}`);
  return out;
}

/** #844's bytes: 24 lines per app, none of them invalid. The numbers are compared by hand. */
export function bytesProblems(texts) {
  return texts.flatMap((t, i) => {
    const which = i ? 'after' : 'before', lines = plain(t).split('\n').filter((l) => / run \d /.test(l));
    const bad = lines.filter((l) => /NOT VALID|NO LINE/.test(l) || !/bytes=/.test(l));
    return [...(lines.length === 24 ? [] : [`${which}: ${lines.length} lines, expected 24`]), ...bad.map((l) => `${which}: ${oneLine(l)}`)];
  });
}

/** The template app: what its log has to say. `sha`: of apps/starter.apk. Exit 0 alone proves nothing. */
export function starterProblems(log, sha, pictures) {
  const lines = plain(log ?? '').split('\n').map((l) => l.trim()), out = [];
  if (!sha) out.push('no hash of starter.apk in apps/SHA256');
  else if (!lines.some((l) => l.startsWith(`${sha} `))) out.push(`the log does not name the APK ${sha.slice(0, 12)}…`);
  if (!lines.includes('installed: minSdk=28 targetSdk=36')) out.push('no line "installed: minSdk=28 targetSdk=36"');
  const starts = lines.filter((l) => l === 'Status: ok').length;
  if (starts !== 2) out.push(`"Status: ok" ${starts} times, expected 2`);
  if (!lines.includes('crash buffer: 0 lines')) out.push('no line "crash buffer: 0 lines"');
  if (!lines.includes('as expected')) out.push('no line "as expected"');
  for (const l of lines) if (/^RED /.test(l)) out.push(l);
  for (const [name, bytes] of Object.entries(pictures)) {
    if (!bytes) out.push(`no ${name} picture of this run`);
    else if (bytes.length < 1000 || bytes.readUInt32BE(0) !== 0x89504e47 || !bytes.subarray(-12).includes('IEND')) out.push(`the ${name} picture is no whole PNG`);
  }
  if (pictures.light && pictures.dark && pictures.light.equals(pictures.dark)) out.push('the light and the dark picture are the same');
  return out;
}

const PARTS861 = [...Array(3).fill(['empty', 'known']).flat(), ...Array(6).fill('color'), ...Array(6).fill('text')];
/** #861's bytes: four installs (before, after, before, after) with every part measured once, four checks, two verdicts. */
export function bytes861Problems(lines, result, log) {
  const all = plain(lines ?? '').split('\n'), out = [], have = count(all.map((l) => /^(\d \w+) meter:(\w+:\d+) .*bytes=\d/.exec(l)).filter(Boolean).map((m) => `${m[1]} ${m[2]}`));
  for (const app of ['before', 'after']) {
    const want = [1, 2, 3, 4].filter((t) => (t % 2 ? 'before' : 'after') === app).flatMap((t) => PARTS861.map((p, i) => `${t} ${app} ${p}:${i + 1}`));
    const got = want.filter((k) => have.get(k) === 1).length;
    if (got !== want.length) out.push(`${app}: ${got} measured lines, expected ${want.length}`);
  }
  const apks = all.map((l) => /^== round \d (before|after) ([0-9a-f]{64}) /.exec(l)).filter(Boolean);
  if (apks.length !== 4) out.push(`${apks.length} installs, expected 4`);
  if (new Set(apks.map((m) => m[2])).size !== 2) out.push('the two apps are not two different APKs');
  const checks = [1, 2, 3, 4].filter((t) => plain(log ?? '').split('\n').includes(`check ${t} ok`)).length;
  if (checks !== 4) out.push(`${checks} setup checks ok, expected 4`);
  for (const part of ['color', 'text']) {
    const verdict = plain(result ?? '').split('\n').find((l) => l.startsWith(`${part}: difference`));
    if (!verdict) out.push(`no verdict for ${part}`);
    else if (!/: passed$/.test(verdict)) out.push(verdict);
  }
  return out;
}

/** Lines in which the parity5 run says that it started a cell again. */
export const emulatorRetries = (log) => plain(log).split('\n').filter((l) => /emulator fault \(.*then again/.test(l)).map((l) => l.trim());

const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());

/** The exit codes run.sh gives itself. A stage with one of the first group did not start. */
const NOT_RUN = { 87: 'its files are missing', 88: 'too little free space', 89: 'English is not the first language', 93: 'the files from the other machine are missing or not the right ones', 96: 'the emulator was gone', 97: 'the lease might have ended during it', 98: 'the emulator did not open', 99: 'the emulator was not set up' };
const WHY = { 90: 'the checkout was not clean at the commit', 91: 'another APK was installed', 92: 'result not passed, or too noisy for a verdict', 94: 'another parity5 build was in the way', 95: 'files could not be copied', 124: 'stopped at its time limit', 125: 'stopped: too little free space' };

/** Compares one stage. `problems` is empty only when it is as expected. */
export function judge(stage, got, exits, commit) {
  const problems = [];
  const total = got.passed + got.failed + got.skipped;
  if (!total) problems.push('no test ran');
  if (got.passed !== stage.passed) problems.push(`${got.passed} passed, expected ${stage.passed}`);
  if (got.failed) problems.push(`${got.failed} failed`);
  if (got.skipped !== (stage.skipped ?? 0)) problems.push(`${got.skipped} skipped, expected ${stage.skipped ?? 0}`);
  if (got.notRun) problems.push(`${got.notRun} did not run`);
  if (!exits.length) problems.push('no exit code, so the stage did not end');
  for (const e of exits) if (e !== '0') problems.push(`exit code ${e}${WHY[e] ? `: ${WHY[e]}` : ''}`);
  for (const c of got.commits) if (commit && c !== commit) problems.push(`ran at ${c}, expected ${commit}`);
  if (stage.tests) {
    const ran = count(got.ran);
    const want = new Map(stage.tests.map((t) => [t.id, t.name]));
    for (const [id, name] of want) if (!ran.has(id)) problems.push(`did not run: ${name}`);
    for (const [id, n] of ran) {
      const name = want.get(id) ?? got.names.get(id);
      if (!want.has(id)) problems.push(`not in the list: ${name}`);
      if (n > 1) problems.push(`ran ${n} times: ${name}`);
    }
  }
  problems.push(...got.notes);
  return problems;
}

const EMPTY = () => ({ passed: 0, failed: 0, skipped: 0, notRun: 0, red: [], skips: [], ran: [], commits: new Set(), notes: [] });

/** On a leased emulator the parity5 target is called android-cloud, and every test has another ID there: they are matched by cell. */
function byCell(report, tests) {
  const cell = (name) => decodeURIComponent(name).split('parity5 android: ')[1], ids = new Map(tests.map((t) => [cell(t.name), t.id]));
  for (const x of report.run.results) if (x.targetId === 'android' || x.targetId === 'android-cloud') { x.targetId = 'android'; x.id = ids.get(cell(x.testId)) ?? x.id; }
  return report;
}

/** parity5: the four numbers decide, not the runner's passed and failed: a cell of group (b) is a red test there, and no red here. */
function parity(dir, s, got, exits, commit) {
  const problems = [], c = s.cells;
  if (/^[0-9a-f]{40}$/.test(commit) && spawnSync('git', ['-C', c.checkout, 'diff', '--quiet', commit, '--', ...['geometry-outcome', 'control-size', 'control-boxes', 'exact-geometry'].map((f) => `tests/e2e/parity5/${f}.ts`)]).status !== 0)
    problems.push(`the judge's rules in ${c.checkout} are not those of the commit`);
  const read = readCells(join(dir, c.dir), c.names, judgeOf(c.checkout)), report = parityReport(read);
  const failed = got.failed, same = { ...got, passed: got.passed + failed, failed: 0 };
  problems.push(...judge(s, same, exits.map((e) => (e === '1' && failed ? '0' : e)), commit));
  if (failed && exits.length && exits.every((e) => e === '0')) problems.push(`exit code 0, but ${failed} tests failed`);
  // Each test against its cell: green only with group (a) or a caught self-test.
  let others = 0;
  for (const { id, name } of s.tests) {
    const cell = name.split('parity5 android: ')[1], x = read.cells.get(cell), status = got.status.get(id);
    if (!status) continue;
    if (!c.names.includes(cell)) { if (status === 'passed') others++; else problems.push(`${status}: ${name}`); continue; }
    const green = !!x && (x.group === 'a' || (x.group === 'selftest' && !x.why));
    if (x && green !== (status === 'passed')) problems.push(`${cell}: its test ${status}, but the cell is ${x.group === 'selftest' ? 'a self-test that was ' + (x.why ? 'not caught' : 'caught') : `in group ${x.group}`}`);
  }
  problems.push(...report.problems);
  Object.assign(got, { passed: report.green + report.selftests - report.missed + others, failed: report.red + report.missed, notRun: Math.max(report.apart, got.notRun), red: [] });
  return { problems, lines: report.lines };
}

/** Stages that are one script: what proves them. */
const PROOF = {
  starter: (dir, s, text) => {
    const sha = /^([0-9a-f]{64}) +starter\.apk$/m.exec(text('../apps/SHA256') ?? '')?.[1];
    const picture = (m) => { const f = join(dir, `starter-out/${m}.png`); return existsSync(f) ? readFileSync(f) : null; };
    return starterProblems(text(s.files[0]), sha, { light: picture('light'), dark: picture('dark') });
  },
  caret: (dir, s, text) => caretProblems(text(s.files[0]) ?? '', text(s.files[1]) ?? ''),
  bytes: (dir, s, text) => bytesProblems(s.files.map((f) => text(f) ?? '')),
  bytes861: (dir, s, text) => bytes861Problems(text(s.files[0]), text(s.files[1]), text(s.files[2])),
};

export function summary(dir) {
  const plan = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8'));
  const text = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const rows = [], detail = [];
  let ok = plan.stages.length > 0;
  for (const s of plan.stages) {
    const missing = s.files.filter((f) => text(f) === null);
    const found = s.files.filter((f) => text(f) !== null);
    const exits = [s.exit].flat().flatMap((f) => (text(f) ?? '').split('\n').filter(Boolean));
    let got = EMPTY();
    let problems;
    const noExit = [s.exit].flat().filter((f) => !text(f)?.trim());
    try {
      if (s.kind === 'e2e') got = readE2e(found.map((f) => JSON.parse(text(f))).map(s.cells ? (x) => byCell(x, s.tests) : (x) => x), s.once);
      else if (s.kind === 'device' && found.length) got = readDevice(text(found[0]));
      const proof = PROOF[s.kind]?.(dir, s, text);
      if (proof) { const ran = s.files.some((f) => text(f)?.trim()); got.passed = ran && !proof.length && exits.join() === '0' ? 1 : 0; got.failed = ran && !got.passed ? 1 : 0; }
      if (s.cells) { const p = parity(dir, s, got, exits, plan.commit); problems = p.problems; detail.push('', `**${s.name}: the cells**`, '', ...p.lines); }
      else problems = judge(s, got, exits, plan.commit);
      if (proof) problems.push(...proof);
      else if (!['e2e', 'device'].includes(s.kind)) problems.push(`nothing says what proves a stage of the kind ${s.kind}`);
    } catch (e) { problems = [`not readable: ${e.message}`]; }
    if (exits.length) problems.push(...noExit.map((f) => `no ${f}, so that run did not end`));
    problems.unshift(...missing.map((f) => `no ${f}`));
    const why = NOT_RUN[exits[0]];
    if (why) problems = [`NOT RUN: ${why}`], got = { ...EMPTY(), notRun: s.passed + (s.skipped ?? 0) };
    const retries = (s.logs ?? []).flatMap((f) => emulatorRetries(text(f) ?? ''));
    if (problems.length) ok = false;
    rows.push(`| ${s.name} | ${s.passed} / 0 / ${s.skipped ?? 0} | ${got.passed} / ${got.failed} / ${got.skipped} | ${got.notRun} | ${retries.length} | ${why ? 'NOT RUN' : problems.length ? 'RED' : 'as expected'} |`);
    if (problems.length || retries.length || got.skips.length) {
      detail.push('', `**${s.name}**`, ...problems.map((p) => `- ${p}`));
      if (got.red.length) detail.push(...got.red.map((r) => `- red: ${r}`));
      if (got.skips.length) detail.push(...got.skips.map((r) => `- skipped: ${r}`));
      if (retries.length) detail.push(...retries.map((r) => `- emulator retry: ${r}`));
    }
  }
  return { ok, text: [`API ${plan.api}, commit ${plan.commit}`, '', '| Stage | Expected passed / failed / skipped | Actual | Not run | Emulator retries | Result |', '|---|---|---|---|---|---|', ...rows, ...detail, '', ok ? 'ALL AS EXPECTED' : 'NOT AS EXPECTED'].join('\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = summary(resolve(process.argv[2]));
  console.log(s.text);
  process.exitCode = s.ok ? 0 : 1;
}
