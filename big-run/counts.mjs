#!/usr/bin/env node
// Expected against actual for one big run, and every red test with its failing line.
//   node counts.mjs <run folder>      reads <run folder>/expected.json; exit 0 only when every stage is as expected
// expected.json: { "commit": "...", "api": 34, "stages": [ {
//   "name": "e2e", "kind": "e2e" | "device" | "script" | "caret" | "bytes",
//   "passed": 374, "skipped": 0,            // what has to come out
//   "tests": [{ "id", "name" }, ...],       // optional, kind e2e: what has to run, from `e2e list`
//   "cells": { "dir": "...", "count": 453 }, // optional, parity5: the result folders with a report.json
//   "files": ["e2e-out/report.json"],       // kind e2e: one report per part; device and script: one log
//   "once": "<id>",                          // optional: this test may be in two reports and counts once
//   "exit": "e2e.exit" } ] }                // the exit code of the command; a list when there were several runs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replaceAll('\r', '');
const oneLine = (s) => plain(s).split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, 400);

/** The runner's report.json files of one stage. A test outside the selection is not counted. */
export function readE2e(reports, once) {
  const out = { passed: 0, failed: 0, skipped: 0, notRun: 0, red: [], skips: [], ran: [], names: new Map(), commits: new Set(), notes: [] };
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
      if (s.kind === 'e2e') got = readE2e(found.map((f) => JSON.parse(text(f))), s.once);
      else if (s.kind === 'device' && found.length) got = readDevice(text(found[0]));
      else if (s.kind !== 'device') got.passed = exits.filter((e) => e === '0').length, got.failed = exits.length - got.passed;
      problems = judge(s, got, exits, plan.commit);
    } catch (e) { problems = [`not readable: ${e.message}`]; }
    if (!missing.length && s.kind === 'caret') problems.push(...caretProblems(text(s.files[0]), text(s.files[1])));
    if (!missing.length && s.kind === 'bytes') problems.push(...bytesProblems(s.files.map(text)));
    if (exits.length) problems.push(...noExit.map((f) => `no ${f}, so that run did not end`));
    if (s.cells) {
      const folder = join(dir, s.cells.dir);
      const have = new Set(existsSync(folder) ? readdirSync(folder).filter((c) => existsSync(join(folder, c, 'report.json'))) : []);
      const n = have.size, want = new Set(s.cells.names ?? []);
      if (n && want.size) {
        for (const c of want) if (!have.has(c)) problems.push(`no result folder: ${c}`);
        for (const c of have) if (!want.has(c)) problems.push(`result folder of no listed test: ${c}`);
      }
      if (n !== s.cells.count) problems.push(`${n} result folders, expected ${s.cells.count}`);
      else detail.push('', `${s.name}: ${n} result folders, as expected`);
    }
    problems.unshift(...missing.map((f) => `no ${f}`));
    const why = NOT_RUN[exits[0]];
    if (why) problems = [`NOT RUN: ${why}`];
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
