import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { FAIL_CLOSED_CATEGORIES, formatCodeFrame, type FailClosedCategory } from '@bake-native/compiler';
import type { BuildReport } from './build.ts';
import type { Reporter } from './terminal.ts';

export function printReport(
  report: BuildReport,
  ui: Reporter,
  json: boolean,
  check?: string,
  opts: { root?: string; verbose?: boolean } = {},
) {
  if (json) {
    const { aotText, ...data } = report;
    const { compiled, ...checked } = data;
    process.stdout.write(JSON.stringify(check ? checked : data) + '\n');
    return;
  }
  // Keep diagnostics on stderr when stdout is redirected or suppressed.
  if (report.aotText && report.aot?.errors) console.error(report.aotText + '\n');
  else if (report.aotText && report.aot?.warnings) console.log(report.aotText + '\n');
  if (check && !ui.rich) console.log(check);
  const sourceCache = new Map<string, string>();
  const readSource = (file: string): string => {
    if (!opts.root || !file) return '';
    if (!sourceCache.has(file)) {
      let text = '';
      try {
        text = readFileSync(resolve(opts.root, file), 'utf8');
      } catch {}
      sourceCache.set(file, text);
    }
    return sourceCache.get(file)!;
  };
  for (const [t, r] of Object.entries(report.targets)) {
    const where = r.dir ? relative(process.cwd(), r.dir) : '';
    const plain = `${r.ok ? '✓' : '✗'} ${t.padEnd(8)} ${r.ms.toFixed(0).padStart(5)} ms${check ? '' : '  ' + where}`;
    const result = [t, r.bundler, r.ms.toFixed(0) + ' ms', where].filter(Boolean).join(' · ');
    ui.line(r.ok ? 'success' : 'error', result, plain, r.ok ? process.stdout : process.stderr);
    const say = r.ok ? console.log : console.error;
    if (!r.ok && r.summary?.byCategory && Object.keys(r.summary.byCategory).length) {
      const cats = Object.entries<number>(r.summary.byCategory)
        .sort(
          ([a], [b]) =>
            (FAIL_CLOSED_CATEGORIES[a as FailClosedCategory]?.order ?? 99) -
            (FAIL_CLOSED_CATEGORIES[b as FailClosedCategory]?.order ?? 99),
        )
        .map(([cat, count]) => `${FAIL_CLOSED_CATEGORIES[cat as FailClosedCategory]?.label ?? cat}: ${count}`)
        .join(' · ');
      say(`    summary: ${r.summary.total} ${r.summary.total === 1 ? 'error' : 'errors'} (${cats})`);
    }
    for (const d of [...(r.diagnostics ?? []), ...(r.warnings ?? [])]) say('    ' + d);
    if (!r.ok && opts.verbose && opts.root && r.errors?.length) {
      for (const err of r.errors) {
        const frame = formatCodeFrame(readSource(err.file), err.line, err.column, err.subject);
        if (!frame) continue;
        say(`    ${err.file}:${err.line}:${err.column} [${err.id}]`);
        for (const fl of frame.split('\n')) say('      ' + fl);
      }
    }
    if (r.webOnly)
      console.log(
        `    web-only CSS left out (css.webOnly): ${r.webOnly.map((w) => `${w.entry}${w.css.length > 1 ? ` ×${w.css.length}` : ''}`).join(', ')}`,
      );
    if (!check && r.symbols) {
      console.log(`    symbols: ${relative(process.cwd(), r.symbols)}`);
    }
    const g = !check && r.registration;
    if (g)
      console.log(
        `    modules: ${[...g.modules, ...g.appModules].join(', ') || 'none'} -> ${relative(process.cwd(), g.dir)}${g.written.length ? '' : ' (unchanged)'}`,
      );
  }
  if (report.typecheck) {
    const tc = report.typecheck;
    if (tc.skipped) {
      ui.line('info', `typecheck · skipped (${tc.reason})`, `- typecheck  skipped (${tc.reason})`);
    } else {
      const unchecked = tc.unchecked ?? [];
      const mark = !tc.ok ? '✗' : unchecked.length ? '!' : '✓';
      const plain = `${mark} ${'typecheck'.padEnd(8)} ${tc.ms.toFixed(0).padStart(5)} ms${tc.tool ? '  ' + tc.tool : ''}`;
      const rich = ['typecheck', tc.tool, tc.ms.toFixed(0) + ' ms'].filter(Boolean).join(' · ');
      ui.line(
        !tc.ok ? 'error' : unchecked.length ? 'warn' : 'success',
        rich,
        plain,
        tc.ok ? process.stdout : process.stderr,
      );
      const say = tc.ok ? console.log : console.error;
      for (const d of tc.diagnostics) say('    ' + d);
      if (unchecked.length) {
        const files = unchecked.length === 1 ? '1 .tsrx file was' : `${unchecked.length} .tsrx files were`;
        say(`    ${files} not type checked: ${tc.tool ?? 'TypeScript'} cannot read .tsrx.`);
        for (const file of unchecked.slice(0, 10)) say('      ' + file);
        if (unchecked.length > 10) say(`      and ${unchecked.length - 10} more`);
      }
      if (!tc.ok && opts.verbose && opts.root && tc.errors.length) {
        for (const err of tc.errors) {
          const frame = formatCodeFrame(readSource(err.file), err.line, err.column);
          if (!frame) continue;
          say(`    ${err.file}:${err.line}:${err.column} [${err.code}]`);
          for (const fl of frame.split('\n')) say('      ' + fl);
        }
      }
    }
  }
  const success = (message: string) => ui.line('success', message, '✓ ' + message);
  const appPackages = report.appPackages ?? {};
  const packaged = report.packages ?? {};
  for (const [t, p] of Object.entries<any>(appPackages)) {
    const artifact = p.xcframework ?? p.aar;
    success(
      `${(t + '-package').padEnd(12)} ${p.ms.toFixed(0).padStart(5)} ms  ${relative(process.cwd(), artifact)}  ${p.id} (${p.nativeMembers} native members, nativeBuild ${p.nativeBuild})`,
    );
    if (p.xcframework) {
      console.log(
        `    host: add ${relative(process.cwd(), p.swiftPackage)} as a local Swift package, then \`import ${p.product}\`; ${p.product}.makeViewController() or ${p.product}.makeView(fitsContent: true)`,
      );
    } else if (p.aar) {
      console.log(
        `    Maven: ${relative(process.cwd(), p.pom)} or add com.bakenative:bakenative once + ${relative(process.cwd(), p.aar)}, then \`${p.androidPackage}.${p.product}.createView(context)\` (or fitsContent = true for inline embedding)`,
      );
    }
  }
  for (const [t, p] of Object.entries(packaged)) {
    success(
      `${(t + '-spm').padEnd(8)} ${p.ms.toFixed(0).padStart(5)} ms  ${relative(process.cwd(), p.dir)}  (${p.names.map((n: string) => n + '.xcframework').join(' + ')})`,
    );
    console.log(
      `    local:  .package(path: "${relative(process.cwd(), p.dir)}")  ->  import ${p.product}; ${p.product}View()`,
    );
    console.log(
      `    remote: upload ${p.names.map((n: string) => n + '.xcframework.zip').join(', ')} to ${p.baseURL}/ (see Package.remote.swift):`,
    );
    for (const n of p.names)
      console.log(
        `      .binaryTarget(name: "${n}", url: "${p.baseURL}/${n}.xcframework.zip", checksum: "${p.checksums[n]}")`,
      );
  }
  if (report.standalone) success(`standalone  ${relative(process.cwd(), report.standalone)}`);
  if (report.standaloneInstallers?.length) {
    for (const inst of report.standaloneInstallers) success(`installer   ${relative(process.cwd(), inst)}`);
  } else if (report.standaloneInstaller) {
    success(`installer   ${relative(process.cwd(), report.standaloneInstaller)}`);
  }
  if (report.standaloneUpdateManifest)
    success(`updates     ${relative(process.cwd(), report.standaloneUpdateManifest)}`);
  for (const d of report.diagnostics) (report.ok ? console.log : console.error)(d);
  const action = check ? 'Check' : 'Build';
  ui.end(action + (report.ok ? ' complete' : ' failed'), report.ok);
}
