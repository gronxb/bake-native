import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { coreSource as here } from './toolchain.js';
import { computeHbcIdentity } from '@bake-native/core/host';
import { COMPAT } from './compat.js';
import { sha256, type NativeExtraChunk } from './native-chunks.ts';
import { debugIdFooter, deterministicDebugId } from './symbolication/vlq.ts';
import { toolTimeout } from './tool-run.js';

export const bakePreludeSource = join(here, 'bake-prelude.js');
// ---------------------------------------------------------------- args

/**
 * hermesc flags. `-Xes6-block-scoping` is always added (also to `--hermesc-flags`): without it Hermes compiles `let` / `const` as function
 * scoped, so a closure made in a loop sees the loop variable's last value. Octane's commit queues
 * `for (const { next } of effectChanges) tasks.push(() => runOwnedEffectCreate(next))`: every
 * passive effect then ran one component's effect (List never subscribed, an interval was
 * started once per effect in the tree and never cleared).
 */
const HERMESC_REQUIRED = ['-Xes6-block-scoping'];

/**
 * The bake's traps (bake-prelude.js) as Hermes bytecode, for `BAKE_FRAME_PRELUDE`: bake-frame and
 * bake-snap run it before a bundle's app.hbc, so the first render is checked and none of it is in
 * the bundle. Compiled once per source and hermesc into the OS temp directory.
 */
export function bakePrelude(hermesc: string): string {
  const source = readFileSync(bakePreludeSource);
  const key = createHash('sha256').update(source).update(hermesc).digest('hex').slice(0, 16);
  const out = join(tmpdir(), `bake-frame-prelude-${key}.hbc`);
  if (existsSync(out)) return out;
  const tmp = `${out}.${process.pid}`;
  const run = spawnSync(hermesc, [...HERMESC_REQUIRED, '-O', '-emit-binary', '-out', tmp, bakePreludeSource], {
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
  });
  if (run.status !== 0)
    throw new Error(
      `hermesc failed for the bake prelude (${bakePreludeSource}):\n${run.stderr || run.error?.message || `exit ${run.status}`}`,
    );
  renameSync(tmp, out);
  return out;
}

interface HermesOptions {
  hermesc: string;
  hermescFlags: string;
  sourceMap?: boolean;
}

/** hermesc on `source`, written to `out`. Runs in `cwd` when given so absolute build paths never leak into bytecode. */
export function hermescCompile(opts: HermesOptions, target: string, source: string, out: string, cwd?: string) {
  const t0 = performance.now();
  const flags = opts.hermescFlags.split(/\s+/).filter(Boolean);
  for (const f of HERMESC_REQUIRED) if (!flags.includes(f)) flags.push(f);
  if (opts.sourceMap && !flags.includes('-output-source-map')) flags.push('-output-source-map');
  const run = spawnSync(opts.hermesc, [...flags, '-emit-binary', '-out', out, source], {
    ...(cwd ? { cwd } : {}),
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    timeout: toolTimeout('hermesc') > 0 ? toolTimeout('hermesc') * 1000 : undefined,
  });
  // spawnSync (not execTool): the warnings on stderr of a successful run are reported.
  if (run.status !== 0)
    throw new Error(
      `hermesc failed for ${target}:\n${run.stderr || run.error?.message || (run.signal ? `killed (${run.signal}, time limit ${toolTimeout('hermesc')} s: BAKE_TOOL_TIMEOUT_HERMESC)` : `exit ${run.status}`)}`,
    );
  // The ahead-of-time compiler's warnings do not fail the build: the report (and `bake dev`) shows them.
  return { ms: performance.now() - t0, warnings: hermescWarnings(run.stderr, basename(source)) };
}

/** hermesc's `<file>:<line>:<col>: warning: <message>` lines, as app.js positions. Undeclared
 *  variables are left out: the fail-closed globals check (global-unknown) owns them, and hermesc
 *  also names every host global (console, the runtime's own) the native runtime defines. */
function hermescWarnings(stderr?: string | null, file = 'app.js'): string[] {
  const out: string[] = [];
  for (const line of (stderr ?? '').split(/\r?\n/)) {
    const m = line.match(/:(\d+):(\d+): warning: (.*)$/);
    if (m && !/^the variable ".*" was not declared/.test(m[3])) out.push(`${file}:${m[1]}:${m[2]}: warning: ${m[3]}`);
  }
  return out;
}

/** The identity the .baked header stores to pair a frame with its HBC (core `hbc_identity`): for
 *  Hermes bytecode, FNV-1a 64 of the SHA-1 hermesc writes in its last 20 bytes, so hosts check it
 *  without reading the file; anything else, FNV-1a 64 of all of it. */
export function hbcIdentity(buf: Buffer): string {
  const hermes =
    buf.length >= 56 && buf.readBigUInt64LE(0) === 0x1f1903c103bc1fc6n && buf.readUInt32LE(32) === buf.length;
  return fnv1a64(hermes ? buf.subarray(buf.length - 20) : buf);
}

function fnv1a64(buf: Uint8Array): string {
  let h = 0xcbf29ce484222325n;
  for (const b of buf) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

/** Insert a zero-line-shift Debug ID footer right before any trailing `//# sourceURL=` comment. */
function withDebugId(code: string, debugId: string): string {
  const footer = debugIdFooter(debugId);
  const idx = code.lastIndexOf('\n//# sourceURL=');
  if (idx >= 0) {
    return code.slice(0, idx + 1) + footer + code.slice(idx + 1);
  }
  return code + (code.endsWith('\n') ? '' : '\n') + footer;
}

export function compileNative(
  opts: HermesOptions,
  target: string,
  outDir: string,
  js: string,
  extraChunks: NativeExtraChunk[],
) {
  const debugIds: Record<string, string> = {};
  let appSource = js;
  if (opts.sourceMap) {
    const id = deterministicDebugId(`${target}:app.hbc:${COMPAT.hermes.bytecode}:${js}`);
    debugIds['app.hbc'] = id;
    appSource = withDebugId(js, id);
  }
  const files: Record<string, string> = { 'app.js': sha256(appSource) };
  writeFileSync(join(outDir, 'app.js'), appSource);
  const chunks = extraChunks.map(({ code, jsRel, hbcRel }) => {
    let chunkSource = code;
    if (opts.sourceMap) {
      const id = deterministicDebugId(`${target}:${hbcRel}:${COMPAT.hermes.bytecode}:${code}`);
      debugIds[hbcRel] = id;
      chunkSource = withDebugId(code, id);
    }
    const path = join(outDir, jsRel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, chunkSource);
    files[jsRel] = sha256(chunkSource);
    return { id: hbcRel, jsBytes: Buffer.byteLength(chunkSource), hbcBytes: 0 };
  });
  const warnings: string[] = [];
  let hermescMs = 0;
  function compile(source: string, file: string, extraFlags: string[] = []) {
    const compileOpts = extraFlags.length
      ? { ...opts, hermescFlags: [opts.hermescFlags, ...extraFlags].filter(Boolean).join(' ') }
      : opts;
    const compiled = hermescCompile(compileOpts, target, source, file, outDir);
    hermescMs += compiled.ms;
    warnings.push(...compiled.warnings);
    const bytes = readFileSync(join(outDir, file));
    const version = bytes.readUInt32LE(8);
    if (version !== COMPAT.hermes.bytecode)
      throw new Error(
        `${file} is Hermes bytecode v${version}; runtime ${COMPAT.runtime.version} runs only v${COMPAT.hermes.bytecode} (@bake-native/core/compat.json)`,
      );
    files[file] = sha256(bytes);
    return bytes;
  }
  const hbc = compile('app.js', 'app.hbc');
  for (const [i, c] of extraChunks.entries()) {
    const workerFlags = c.isWorker ? ['-emit-async-break-check'] : [];
    chunks[i].hbcBytes = compile(c.jsRel, c.hbcRel, workerFlags).length;
  }
  return {
    files,
    chunks,
    debugIds,
    hermescMs,
    warnings,
    jsBytes: Buffer.byteLength(appSource),
    hbcBytes: hbc.length,
    hbcFnv: hbcIdentity(hbc),
    frameIdentity: computeHbcIdentity(hbc),
    hermesBytecode: hbc.readUInt32LE(8),
  };
}
