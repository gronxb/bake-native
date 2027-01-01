// Builds the fixtures of this folder and other small apps through the built CLI.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';

export const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '../..');
export const bake = join(repo, 'packages/cli/dist/bake.js');

export const header = (text: string, key: string): string | undefined =>
  text.match(new RegExp(`${key}:\\s*([^*\\n]+)`))?.[1].trim();
export const expected = (text: string): string[] => {
  const e = header(text, 'expect')!;
  return e === '(none)'
    ? []
    : e
        .split(/[\s,]+/)
        .filter(Boolean)
        .sort();
};

export interface FixtureError {
  id: string;
  message: string;
  file?: string;
  line: number;
  column: number;
  ticket?: unknown;
}

/** The TypeError of checked-host.js in strict mode, with what `bake build` reports. */
export interface HostError extends TypeError {
  bakeHostErrors: { at: string; id: string; message: string }[];
}
export const isHostError = (error: unknown): error is HostError =>
  error instanceof TypeError && 'bakeHostErrors' in error && Array.isArray(error.bakeHostErrors);

export interface FixtureResult {
  name: string;
  target: string;
  text: string;
  /** The output of a build that gave no JSON report. */
  error?: string;
  ok: boolean;
  ids: string[];
  errors: FixtureError[];
  diagnostics: string[];
}

/** Builds one fixture app in a temp copy. */
export function buildFixture(name: string, { linkRoot = false } = {}): Promise<FixtureResult> {
  const src = join(here, 'apps', name);
  const text = readFileSync(join(src, 'src/App.tsrx'), 'utf8');
  const target = header(text, 'target') ?? 'windows';
  const work = mkdtempSync(join(tmpdir(), `bake-fail-closed-${name}-`));
  const root = linkRoot ? join(work, 'app') : work;
  if (linkRoot) mkdirSync(root);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  cpSync(join(src, 'src'), join(root, 'src'), { recursive: true });
  // An app's own native views (native/views/*.view.json), its package.json "bakenative".views and
  // its bake.config.ts (android.minSdk).
  for (const extra of ['native', 'package.json', 'bake.config.ts']) {
    if (existsSync(join(src, extra))) cpSync(join(src, extra), join(root, extra), { recursive: true });
  }
  const entry = linkRoot ? join(work, 'linked-app') : root;
  if (linkRoot) symlinkSync(root, entry, 'junction');
  return new Promise((done) => {
    const child = spawn(process.execPath, [bake, 'build', '--root', entry, '--target', target, '--json'], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code, signal) => {
      rmSync(work, { recursive: true, force: true });
      let report;
      try {
        report = JSON.parse(out);
      } catch {
        return done({
          name,
          target,
          text,
          error: `no JSON report, exit ${code ?? signal}:\n${out}\n${err}`,
          ok: false,
          ids: [],
          errors: [],
          diagnostics: [],
        });
      }
      const r = report.targets[target];
      done({
        name,
        target,
        text,
        ok: r.ok,
        ids: [...new Set<string>((r.errors ?? []).map((e) => e.id))].sort(),
        errors: r.errors ?? [],
        diagnostics: r.diagnostics ?? [],
      });
    });
  });
}

/** An app in a temp directory; `run` gives the JSON report of a `bake` command. */
export function buildApp(t) {
  const root = mkdtempSync(join(tmpdir(), 'bake-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  const source = (text) => writeFileSync(join(root, 'src/App.tsrx'), text);
  const run = (command, targets) => {
    const r = spawnSync(process.execPath, [bake, command, '--root', root, '--target', targets, '--json'], {
      encoding: 'utf8',
      cwd: repo,
      maxBuffer: 16 << 20,
    });
    assert.ok(r.stdout, `no report, exit ${r.status ?? r.signal}: ${r.error ?? r.stderr}`);
    const report = JSON.parse(r.stdout);
    assert.equal(r.status, report.ok ? 0 : 1, r.stderr);
    return report;
  };
  return { root, source, run };
}
