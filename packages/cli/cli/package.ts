import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, integer, string } from '@optique/core/valueparser';
import { type AarReport, aarPackageManifest, checkAar } from '../src/aar-check.js';
import { packageConfig } from '../src/package.js';
import {
  type IntegrationPackage,
  type ThirdPartyPlatform,
  androidIdentity,
  integrateThirdParty,
  thirdPartyDeclarations,
} from '../src/third-party.js';

export const packageCheck = command(
  'check',
  object({
    command: constant('package check'),
    aar: argument(string({ metavar: 'AAR' })),
    root: optional(
      option('--root', string({ metavar: 'PATH' }), {
        description: message`App directory whose package.json declares the package (default: the BakeNativePackage.json inside the AAR, else .).`,
      }),
    ),
    json: withDefault(flag('--json', { description: message`Print the report as JSON.` }), false),
  }),
  { brief: message`Check an app package AAR for undeclared third-party code.` },
);

export const packageHostCheck = command(
  'host-check',
  object({
    command: constant('package host-check'),
    packages: multiple(argument(string({ metavar: 'PACKAGE' })), { min: 1 }),
    provide: multiple(
      option('--provide', string({ metavar: 'NAME=VERSION', pattern: /^[^=]+=.+$/ }), {
        description: message`A library version the host already links (repeatable).`,
      }),
    ),
    target: optional(
      option('-t', '--target', choice(['android', 'ios'], { metavar: 'TARGET' }), {
        description: message`Check one host target: android or ios (default: both).`,
      }),
    ),
    minSdk: optional(
      option('--min-sdk', integer({ metavar: 'API', min: 1 }), {
        description: message`The host app's Android minSdk: a package that needs a newer version fails.`,
      }),
    ),
    json: withDefault(flag('--json', { description: message`Print the result as JSON.` }), false),
  }),
  {
    brief: message`Check that app packages fit in one host: shared third-party ranges overlap, identities do not collide.`,
  },
);

/** A package for the integration check from an .aar, a BakeNativePackage.json (or its directory), or an app directory. */
function loadPackage(path: string): { pkg: IntegrationPackage; report?: AarReport } {
  const abs = resolve(path);
  const source = relative(process.cwd(), abs) || '.';
  if (!existsSync(abs)) throw new Error(`${source}: path not found`);
  const fromManifest = (m: any): IntegrationPackage => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error(`${source}: invalid BakeNativePackage.json`);
    const name = m.name ?? basename(abs);
    const id = m.id ?? `com.bakenative.app.${name}`;
    return {
      name,
      id,
      source,
      thirdParty: thirdPartyDeclarations(m.thirdParty, name),
      android: androidIdentity(m.android, { name, id }),
    };
  };
  if (abs.endsWith('.aar')) {
    const buf = readFileSync(abs);
    const m = aarPackageManifest(buf);
    if (!m)
      throw new Error(
        `${source}: no assets/bakenative/<id>/BakeNativePackage.json inside; pass the app directory instead`,
      );
    const pkg = fromManifest(m);
    const report = checkAar(buf, { name: pkg.name, id: pkg.id, android: pkg.android!, thirdParty: pkg.thirdParty });
    pkg.aar = {
      so: [...new Set(report.contents.so.map((s) => s.name))],
      authorities: report.contents.authorities,
      namespace: report.contents.namespace,
      kotlinModules: report.contents.kotlinModules,
      minSdk: report.contents.minSdk,
    };
    return { pkg, report };
  }
  const isDir = statSync(abs).isDirectory();
  if (isDir && existsSync(join(abs, 'package.json')) && !existsSync(join(abs, 'BakeNativePackage.json'))) {
    const cfg = packageConfig(abs);
    if (!cfg) throw new Error(`${source}/package.json has no "bakenative": { "package": { ... } }`);
    return { pkg: { name: cfg.name, id: cfg.id, source, thirdParty: cfg.thirdParty, android: cfg.android } };
  }
  const file = isDir ? join(abs, 'BakeNativePackage.json') : abs;
  if (!existsSync(file)) throw new Error(`${source}: no BakeNativePackage.json found`);
  return { pkg: fromManifest(JSON.parse(readFileSync(file, 'utf8'))) };
}

function printIssues(title: string, report: AarReport) {
  for (const e of report.errors) console.log(`  ✗ [${e.code}] ${e.message}\n      fix: ${e.fix}`);
  for (const w of report.warnings) console.log(`  ! [${w.code}] ${w.message}\n      fix: ${w.fix}`);
  if (!report.errors.length && !report.warnings.length) console.log(`  ✓ ${title}`);
}

/** bake package check <aar>: the package's own code, declared libraries in their declared form, nothing else. */
export function packageCheckCommand(o: InferValue<typeof packageCheck>) {
  const abs = resolve(o.aar);
  if (!existsSync(abs)) throw new Error(`${o.aar}: AAR file not found`);
  const buf = readFileSync(abs);
  const embedded = o.root ? null : aarPackageManifest(buf);
  let pkg;
  if (embedded) {
    const name = embedded.name ?? basename(abs, '.aar');
    const id = embedded.id ?? `com.bakenative.app.${name}`;
    pkg = {
      name,
      id,
      thirdParty: thirdPartyDeclarations(embedded.thirdParty, name),
      android: androidIdentity(embedded.android, { name, id }),
    };
  } else {
    const cfg = packageConfig(resolve(o.root ?? '.'));
    if (!cfg)
      throw new Error(
        `${resolve(o.root ?? '.')}/package.json has no "bakenative": { "package": { ... } } (see guides/packaging.mdx)`,
      );
    pkg = cfg;
  }
  const report = checkAar(buf, pkg);
  if (o.json) process.stdout.write(JSON.stringify({ package: pkg.name, ...report }, null, 2) + '\n');
  else {
    const c = report.contents;
    console.log(
      `${report.ok ? '✓' : '✗'} ${relative(process.cwd(), abs)} (${pkg.name}, ${pkg.android.package}): ${c.ownClasses}/${c.classes} classes own, ${c.so.length} .so, ${c.resources} resources`,
    );
    if (c.minSdk) console.log(`  needs a host app with minSdk ${c.minSdk} or higher`);
    printIssues('only its own code and declared libraries', report);
  }
  process.exitCode = report.ok ? 0 : 1;
}

/** bake package host-check <package>...: the packages one host links, together. */
export function packageHostCheckCommand(o: InferValue<typeof packageHostCheck>) {
  const loaded = o.packages.map(loadPackage);
  const provide: Record<string, string> = {};
  for (const p of o.provide) {
    const eq = p.indexOf('=');
    const key = p.slice(0, eq);
    const val = p.slice(eq + 1);
    if (Object.hasOwn(provide, key)) throw new Error(`--provide: duplicate library "${key}"`);
    provide[key] = val;
  }
  const platforms = o.target ? [o.target as ThirdPartyPlatform] : undefined;
  const result = integrateThirdParty(
    loaded.map((l) => l.pkg),
    { provide, platforms, minSdk: o.minSdk },
  );
  const packageErrors = loaded.filter((l) => l.report && !l.report.ok);
  const ok = result.ok && !packageErrors.length;
  if (o.json) {
    process.stdout.write(
      JSON.stringify(
        {
          ...result,
          ok,
          packages: loaded.map((l) => ({ name: l.pkg.name, source: l.pkg.source, aar: l.report ?? null })),
        },
        null,
        2,
      ) + '\n',
    );
  } else {
    console.log(`${ok ? '✓' : '✗'} ${loaded.length} packages in one host: ${loaded.map((l) => l.pkg.name).join(', ')}`);
    for (const lib of result.libraries) {
      const who = [
        ...lib.shared.map((s) => `${s.package} ${s.version}`),
        ...lib.isolated.map((s) => `${s.package} ${s.version} (isolated)`),
      ].join(', ');
      const pick = lib.shared.length
        ? lib.range
          ? `host links one copy in ${lib.range}${lib.provided ? ` (provides ${lib.provided})` : ''}`
          : 'no common version'
        : 'no host copy';
      console.log(`  ${lib.platform.padEnd(7)} ${lib.name}: ${pick} — ${who}`);
    }
    for (const e of result.errors) console.log(`  ✗ ${e}`);
    for (const l of packageErrors) {
      console.log(`  ✗ ${l.pkg.source}: the package check fails (bake package check ${l.pkg.source}):`);
      for (const e of l.report!.errors) console.log(`      [${e.code}] ${e.message}`);
    }
    for (const n of result.notes) console.log(`  · ${n}`);
  }
  process.exitCode = ok ? 0 : 1;
}
