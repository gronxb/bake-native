// `bake check` and `bake check --aot`: the checks of a build, without its output.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTargets } from './build.ts';
import { printReport } from './build-report.ts';
import { loadRendererCompiler, selectRenderer } from './build-tools.js';
import { RUNTIME_VERSION } from './package.js';
import { reporter, terminalColor } from './terminal.ts';
import { runAppTypecheck } from './typecheck-pass.ts';

/**
 * bake check [--target ...] [--root .] [--json]: the fail-closed checks of bake build (the AOT fast
 * path, then per target the system modules, markup, globals, UI scope, images, fonts and
 * CSS) for every target the app declares in bake.config.ts (every target without one), without
 * hermesc, a bake or anything in dist/: the web bundle goes to a temporary directory, native
 * targets stop after their checks.
 */
export async function checkCommand({
  root,
  locales,
  intl,
  targets,
  styles = [],
  json,
  strictAot,
  androidMinSdk,
  iosMinimumOSVersion,
  permissions,
  renderer,
  screens,
  compiler,
  vite,
  fontSettings,
  direct,
  css,
  notices,
  unbaked,
  allowEmptyFirstScreen,
  prefetch,
  prefetchTokenRefresh,
  resumable,
  resumableWake,
  config,
  from,
  verbose = false,
  typecheck = false,
}: Record<string, any>): Promise<void> {
  const out = mkdtempSync(join(tmpdir(), 'bake-check-'));
  try {
    const ui = reporter(json);
    const heading = `bake check  ${targets.join(', ')}  (${from})`;
    ui.title('BakeNative v' + RUNTIME_VERSION, heading);
    const report = await ui.task('Preparing project', (update) =>
      buildTargets(
        {
          root,
          locales,
          intl,
          out,
          targets,
          styles,
          json,
          strictAot,
          androidMinSdk,
          iosMinimumOSVersion,
          permissions,
          renderer,
          screens,
          compiler,
          vite,
          fontSettings,
          direct,
          css,
          notices,
          unbaked,
          allowEmptyFirstScreen,
          prefetch,
          prefetchTokenRefresh,
          resumable,
          resumableWake,
          aotCheck: true,
          checkOnly: true,
          hermesc: null,
          hermescFlags: '',
          bake: true,
          viewport: '800x600',
        },
        update,
      ),
    );
    report.config = config;
    if (typecheck) {
      const tc = runAppTypecheck(root);
      report.typecheck = tc;
      if (!tc.ok) report.ok = false;
    }
    // Nothing was written: no output directory to report (the web build's was temporary).
    for (const r of Object.values(report.targets))
      if (r.ok) {
        delete r.dir;
        delete r.entry;
        r.checked = true;
      }
    printReport(report, ui, json, heading, { root, verbose });
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** bake check --aot [--root .] [--json] [--strict-aot | --no-strict-aot] [--direct]: the AOT fast-path check
 *  alone (strict by default: exit 1 when it finds something; never with strict off). `--direct`
 *  adds the direct updates report (direct-report.ts), which never fails. */
export async function aotCommand({
  root,
  json,
  strictAot,
  renderer,
  screens,
  direct = false,
}: Record<string, any>): Promise<void> {
  if (!existsSync(root)) throw new Error(`Project directory not found: ${root}`);
  if (selectRenderer(root, renderer, screens) === 'react') {
    const message = 'The template AOT report applies to Octane .tsrx. Run bake check or bake build for React .tsx.';
    if (json)
      process.stdout.write(
        JSON.stringify({ ok: true, skipped: true, renderer: 'react', diagnostics: [message] }) + '\n',
      );
    else console.log(message);
    return;
  }
  const compiler = await loadRendererCompiler(root, 'octane');
  const mode = compiler.resolveStrictAot(root, strictAot);
  let result;
  try {
    result = compiler.checkProject(root, mode);
  } catch (e: any) {
    const msg = mode.strict ? `strict AOT: the check failed: ${e.message}` : `aot check: ${e.message}`;
    if (json) {
      process.stdout.write(
        JSON.stringify({
          ok: !mode.strict,
          strict: mode.strict,
          diagnostics: [msg, ...(mode.strict ? [compiler.strictOptOut()] : [])],
        }) + '\n',
      );
    } else {
      (mode.strict ? console.error : console.log)(mode.strict ? `${msg}\n${compiler.strictOptOut()}` : msg);
    }
    if (mode.strict) process.exitCode = 1;
    return;
  }
  const report = direct ? (await import('@bake-native/compiler')).directReport(root) : null;
  const failed = result.strict && result.findings.length > 0;
  if (json)
    process.stdout.write(
      JSON.stringify(report ? { ...compiler.jsonReport(result), direct: report } : compiler.jsonReport(result)) + '\n',
    );
  else {
    const say = failed ? console.error : console.log;
    say(compiler.formatReport(result, root, { color: terminalColor(failed ? process.stderr : process.stdout) }));
    if (report) console.log('\n' + (await import('@bake-native/compiler')).formatDirectReport(report));
  }
  if (failed) process.exitCode = 1;
}
