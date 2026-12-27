import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { object, or } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { multiple, optional, withDefault } from '@optique/core/modifiers';
import type { InferValue } from '@optique/core/parser';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, string } from '@optique/core/valueparser';
import { memberSignatures } from '@bake-native/compiler';
import {
  FAMILY,
  appModuleSources,
  appModuleSpecs,
  appModules,
  appUnits,
  appViewModules,
  appViewUnit,
  bundleAppModules,
  bundleModules,
  bundleViews,
  checkoutRelative,
  classify,
  desktopPluginFiles,
  desktopViewDefinition,
  generateSpecs,
  greenfieldHost,
  greenfieldModuleFiles,
  installedViews,
  mergeNativeSchemas,
  nativeDeclarations,
  readViewSpec,
  registrationFiles,
  specSnake,
  specsSchema,
  targetFiles,
  targetNativeDeps,
  unpinnedPackages,
  viewCatalog,
  viewFiles,
  viewIssues,
  writeRegistration,
  type ModuleSpec,
  type NativeSchema,
  type ResolvedPermissions,
  type ViewCatalogEntry,
} from '@bake-native/codegen';
import { desktopAppId, type AppIds } from '../src/app-id.ts';
import { loadRendererCompiler } from '../src/build-tools.js';
import { coreSource as packageRoot, repo } from '../src/toolchain.js';
import { materializeAppleRuntime } from '../src/apple-runtime.js';
import { mergeIntlPlans } from '@bake-native/compiler';
import { intlSdk } from '@bake-native/compiler';
import { COMPAT } from '../src/compat.js';
import { intlLibraryFiles } from '../src/intl-library-files.ts';
import { writeCleanTree } from '../src/desktop-plugin-build.ts';
import { loadBakeConfig } from './config.js';
import { customViewBinding, viewNew, viewRenderer } from './views.js';

const templates = fileURLToPath(new URL('../templates/', import.meta.url));
const path = string({ metavar: 'PATH' });
const specArg = string({ metavar: 'SPEC' });
const kotlinPackage = string({
  metavar: 'PACKAGE',
  pattern: /^[a-z_][A-Za-z0-9_]*(\.[a-z_][A-Za-z0-9_]*)*$/,
  errors: { patternMismatch: message`Use a Kotlin package name, such as com.example.app.` },
});
export const moduleTypes = command(
  'types',
  object({
    command: constant('native types'),
    root: withDefault(
      option('--root', path, {
        description: message`App directory containing native/<name>/<Name>.native.ts.`,
      }),
      '.',
    ),
    // Several schemas (e.g. the iOS and the Android app's) give the union of their modules.
    schema: multiple(
      option('--schema', path, {
        description: message`Host-exported native-modules.json file, relative to --root (repeatable).`,
      }),
    ),
    out: withDefault(
      option('--out', path, {
        description: message`Output TypeScript declaration file, relative to --root.`,
      }),
      'src/native.d.ts',
    ),
  }),
  {
    brief: message`Generate TypeScript declarations from the app's native module specs.`,
    description: message`Reads native/<name>/<Name>.native.ts under --root and writes the types of native.<Name> to --out. --schema adds the modules of a native-modules.json a host wrote (modules without a spec); a module both declare must have the same signature in each.`,
  },
);

const link = command(
  'link',
  object({
    command: constant('native link'),
    root: withDefault(
      option('--root', path, {
        description: message`App directory containing bake.config.ts and native/.`,
      }),
      '.',
    ),
    target: option('-t', '--target', choice(['ios', 'mac', 'android', 'windows'], { metavar: 'TARGET' }), {
      description: message`Native target to generate host module registration for: ios, mac, android, or windows.`,
    }),
    // Several bundles (a host showing more than one app) give the union of their modules.
    bundle: multiple(
      option('--bundle', path, { description: message`Bundle directory, relative to --root (repeatable).` }),
    ),
    out: optional(
      option('--out', path, {
        description: message`Output directory, relative to --root (default: .bake/native/<target>).`,
      }),
    ),
    bakenative: optional(
      option('--bakenative', path, {
        description: message`BakeNative source checkout referenced by the generated registration (ios, mac, windows).`,
      }),
    ),
  }),
  {
    brief: message`Generate the registration of the first-party modules an app uses.`,
    description: message`Reads requires.modules of each bundle's manifest.json (--bundle, default: <root>/dist/<target>) and writes the host's registration of exactly those modules to --out (default: <root>/.bake/native/<target>): a SwiftPM package (ios, mac) or Gradle module (android) named BakeNativeAppModules, or a Rust crate (windows) named bakenative-app-modules. The app's own modules the bundles call (requires.nativeModules) get their generated contracts and BakeNativeBundleModules, from the specs in native/<name> of --root and of each bundle's app. Relative --bundle and --out paths resolve against --root, not the current directory. Files whose content is unchanged are not rewritten. --bakenative: the BakeNative checkout the Swift package and the crate reference (default: the one this bake runs from; a bake installed from npm links ios and mac against the prebuilt runtime of its toolchain package, unpacked to .bake/native/bakenative). bake build writes the default output on its own.`,
  },
);

export const moduleGen = command(
  'gen',
  object({
    command: constant('native gen'),
    spec: multiple(
      argument(specArg, {
        description: message`Path to one or more <Name>.native.ts module specs.`,
      }),
      { min: 1 },
    ),
    out: optional(
      option('--out', path, {
        description: message`Output directory (default: generated/ next to each spec).`,
      }),
    ),
    lang: multiple(
      option('--lang', choice(['swift', 'kotlin', 'rust'], { metavar: 'LANG' }), {
        description: message`Limit generated output to one or more languages: swift, kotlin, rust (repeatable; default: all).`,
      }),
    ),
    swiftImport: multiple(
      option('--swift-import', string({ metavar: 'MODULE' }), {
        description: message`Extra Swift module import added to generated Swift contracts (repeatable).`,
      }),
    ),
    kotlinPackage: withDefault(
      option('--kotlin-package', kotlinPackage, {
        description: message`Kotlin package name for generated Kotlin contracts.`,
      }),
      'com.bakenative.generated',
    ),
    rustCrate: withDefault(
      option('--rust-crate', string({ metavar: 'CRATE' }), {
        description: message`Rust runtime crate name referenced by generated Rust contracts.`,
      }),
      'bake_runtime',
    ),
    check: withDefault(
      flag('--check', { description: message`Fail when any generated file is out of date; write nothing.` }),
      false,
    ),
  }),
  {
    brief: message`Generate a native module's contracts and glue from its spec.`,
    description: message`Reads each module spec (<Name>.native.ts) and writes, into --out (default: generated/ next to the spec), <Name>Spec.swift, <Name>Spec.kt and <snake>_spec.rs (--lang keeps some): the records, enums, the protocol / abstract class / trait the implementation conforms to, and the glue. For native view specs, use bake view gen. bake build does this for an app's own modules on every build. --check exits 1 when a generated file differs (CI).`,
  },
);

export const view = command(
  'view',
  or(
    viewNew,
    command(
      'gen',
      object({
        command: constant('native view gen'),
        spec: multiple(
          argument(specArg, {
            description: message`Path to one or more <Name>.native.ts (or legacy <Name>.view.json) view specs.`,
          }),
          { min: 1 },
        ),
        root: optional(
          option('--root', path, {
            description: message`App directory for reading bake.config.ts targets and renderer (default: inferred from native/<name>/ or cwd).`,
          }),
        ),
        out: optional(
          option('--out', path, {
            description: message`Output directory (default: generated/ next to each spec).`,
          }),
        ),
        check: withDefault(
          flag('--check', { description: message`Fail when any generated view file is out of date; write nothing.` }),
          false,
        ),
      }),
      {
        brief: message`Generate view bindings from a TypeScript spec.`,
        description: message`Regenerate the component after editing native/<name>/<Name>.native.ts. For native/views specs, also generate the platform bases and command bindings. --check reports stale output without writing files.`,
      },
    ),
  ),
  { brief: message`Create a TypeScript view spec or regenerate its bindings.` },
);

export const moduleNew = command(
  'new',
  object({
    command: constant('native new'),
    name: argument(
      string({
        metavar: 'NAME',
        pattern: /^[A-Z][A-Za-z0-9]*$/,
        errors: {
          patternMismatch: message`Use an UpperCamelCase module name, such as Clipboard.`,
        },
      }),
      { description: message`UpperCamelCase native module name (for example, Clipboard).` },
    ),
    root: withDefault(
      option('--root', path, { description: message`App directory (reads bake.config.ts targets).` }),
      '.',
    ),
    dir: optional(
      option('--dir', path, {
        description: message`Override output directory, relative to --root (default: <root>/native/<kebab-name>).`,
      }),
    ),
    kotlinPackage: optional(
      option('--kotlin-package', kotlinPackage, {
        description: message`Kotlin package name for the Android implementation (default: bakenative.app.<module>).`,
      }),
    ),
    platform: withDefault(
      option(
        '--platform',
        choice(['all', 'apple', 'ios', 'mac', 'android', 'windows', 'web'], { metavar: 'PLATFORM' }),
        {
          description: message`Scaffold implementations for one target or platform group: all, apple, ios, mac, android, windows, web (overrides bake.config.ts targets when not all).`,
        },
      ),
      'all',
    ),
  }),
  {
    brief: message`Create a TypeScript module spec, implementations and tests.`,
    description: message`Write the TypeScript contract first in native/<name>/<Name>.native.ts. Implement it for the targets in bake.config.ts. A host-defined module using the DSL needs no scaffold.`,
  },
);

export const native = command('native', or(moduleTypes, link, moduleGen, view, moduleNew), {
  brief: message`Link native hosts. Use module or view for spec generation.`,
});

function readSchema(schemaPath: string): NativeSchema {
  if (!existsSync(schemaPath)) {
    throw new Error(
      `no schema at ${schemaPath}: pass the path to a host-exported native-modules.json, or omit --schema to generate types from native/<name>/<Name>.native.ts.`,
    );
  }
  return JSON.parse(readFileSync(schemaPath, 'utf8'));
}

export function nativeTypes(o: Extract<InferValue<typeof native>, { command: 'native types' }>) {
  const root = resolve(o.root);
  const out = resolve(root, o.out);
  // The specs (native/<name>/<Name>.native.ts) are the source; a host's schema (--schema) adds
  // modules that have none (a third-party host's), and must agree with them where both declare one.
  const specs = [...appModuleSpecs(root).values()];
  const paths = o.schema.map((s) => resolve(root, s));
  const sources = paths.map((p) => (relative(dirname(out), p) || p).replaceAll('\\', '/'));
  const baseCounts = new Map<string, number>();
  for (const s of sources) baseCounts.set(basename(s), (baseCounts.get(basename(s)) ?? 0) + 1);
  const labelFor = (s: string) => ((baseCounts.get(basename(s)) ?? 0) > 1 ? s : basename(s));
  const inputs = [
    ...(specs.length ? [{ label: 'native/*', schema: specsSchema(specs) as NativeSchema }] : []),
    ...paths.map((p, i) => ({ label: labelFor(sources[i]), schema: readSchema(p) })),
  ];
  if (!inputs.length)
    throw new Error(`no module specs in ${join(root, 'native')} (bake module new <Name>) and no --schema`);
  const schema = mergeNativeSchemas(inputs);
  checkSchemaViews(root, schema);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    nativeDeclarations(schema, [...(specs.length ? ['native/*/*.native.ts'] : []), ...sources].join(' + ')),
  );
  const n = (schema.modules ?? []).reduce((k, m) => k + (m.members?.length ?? 0), 0);
  const views = schema.views?.length ? `, views ${schema.views.map((v) => v.name).join(', ')}` : '';
  console.log(`✓ ${relative(process.cwd(), out)}  ${schema.modules?.length ?? 0} modules, ${n} members${views}`);
}

/** Each view the host wrote (schema version 2) is a spec this app can render (@bake-native/core's or
 *  the app's native/views) with the same signature: else the host was built from another
 *  version of the spec (schema drift, docs/design/native-views.md). */
function checkSchemaViews(root: string, schema: NativeSchema) {
  if (!schema.views?.length) return;
  const support = JSON.parse(readFileSync(join(packageRoot, 'native-support.json'), 'utf8'));
  const catalog: { name: string; signature: string; file: string }[] = viewCatalog(root, {
    support,
    packageRoot,
    readFile: (f: string) => readFileSync(f, 'utf8'),
    listDir: (d: string) => readdirSync(d),
    exists: existsSync,
  });
  const drift = schema.views.flatMap((v) => {
    const spec = catalog.find((c) => c.name === v.name);
    if (!spec)
      return [
        `${v.name}: the host provides it, but no spec declares it (@bake-native/core views or native/views/${v.name}.native.ts)`,
      ];
    if (spec.signature !== v.signature)
      return [
        `${v.name}: the host implements signature ${v.signature}, ${spec.file} is ${spec.signature} (rebuild the host after \`bake view gen\`)`,
      ];
    return [];
  });
  if (drift.length) throw new Error(`native views differ from their specs:\n  ${drift.join('\n  ')}`);
}

/** `minSdk`: bake.config.ts android.minSdk (the Android module declares it). */
export async function nativeLink(
  o: Extract<InferValue<typeof native>, { command: 'native link' }>,
  minSdk?: number,
  log = console.log,
  extra?: { iosMinimumOSVersion?: string; permissions?: ResolvedPermissions; app?: AppIds },
) {
  const root = resolve(o.root);
  const appId = o.target === 'mac' || o.target === 'windows' ? desktopAppId(o.target, extra?.app, root) : undefined;
  const bundles = (o.bundle.length ? o.bundle : [join('dist', o.target)]).map((b) => resolve(root, b));
  const manifests = bundles.map((b) => {
    const file = join(b, 'manifest.json');
    if (!existsSync(file)) throw new Error(`${file} is missing: run \`bake build --target ${o.target}\` first`);
    return { file: relative(process.cwd(), file), manifest: JSON.parse(readFileSync(file, 'utf8')) };
  });
  for (const m of manifests) {
    if (m.manifest.target !== o.target) throw new Error(`${m.file} targets ${m.manifest.target}, not ${o.target}`);
  }
  if (FAMILY[o.target] === 'android' && o.bakenative) {
    throw new Error('--bakenative only applies to ios, mac, and windows targets (not android).');
  }
  const names: string[] = bundleModules(manifests);
  const intl = mergeIntlPlans(manifests.flatMap((m) => (m.manifest.intl ? [m.manifest.intl] : [])));
  const out = resolve(root, o.out ?? join('.bake/native', o.target));
  let bakenative: string | undefined;
  let prebuilt: string | undefined;
  let windowsPrebuiltPlugin = false;
  if (FAMILY[o.target] !== 'android') {
    // The checkout this bake runs from has the Rust core next to Package.swift (an npm install in
    // an app whose root has a Package.swift of its own is not one).
    const own = existsSync(join(repo, 'Package.swift')) && existsSync(join(repo, 'native/rust/Cargo.toml'));
    const checkout = o.bakenative ? resolve(o.bakenative) : own ? repo : null;
    if (checkout) {
      if (!existsSync(join(checkout, 'Package.swift')))
        throw new Error(
          `--bakenative ${checkout}: not a BakeNative checkout (no Package.swift); clone BakeNative there or pass its path`,
        );
      bakenative = checkoutRelative(out, checkout);
    } else if (FAMILY[o.target] === 'apple') {
      // An npm install: the prebuilt runtime of this host's toolchain package, unpacked into the
      // app as the local Swift package the registration (and the app's project) depends on. A
      // runtime of another release is refused here (src/apple-runtime.ts).
      const runtime = materializeAppleRuntime(root);
      bakenative = checkoutRelative(out, runtime.dir);
      prebuilt = `${relative(process.cwd(), runtime.dir) || '.'}  BakeNative ${COMPAT['@bake-native/core']} runtime (prebuilt${runtime.written ? ', unpacked' : ', unchanged'})`;
    } else if (o.target === 'windows') {
      windowsPrebuiltPlugin = true;
    } else
      throw new Error(
        `--bakenative is required for ${o.target}: pass the path to a BakeNative checkout (containing Package.swift and native/rust/Cargo.toml).`,
      );
  }
  // The native views of the apps, rendered by a bundle or not, with their build units on this host family.
  const support = JSON.parse(readFileSync(join(packageRoot, 'native-support.json'), 'utf8'));
  // The root's views and each bundle's app's own (<app>/dist/<target>: native/views), as for app
  // modules, so a host showing several apps (a catalog of bundles) registers each one's views.
  const catalog: (ViewCatalogEntry & { root: string })[] = [];
  for (const dir of [...new Set([root, ...bundles.map((b) => resolve(b, '..', '..'))])]) {
    const found = viewCatalog(dir, {
      support,
      packageRoot,
      readFile: (f: string) => readFileSync(f, 'utf8'),
      listDir: (d: string) => readdirSync(d),
      exists: existsSync,
    });
    for (const v of found) {
      const seen = catalog.find((c) => c.name === v.name);
      if (!seen) catalog.push({ ...v, root: dir });
      else if (seen.signature !== v.signature)
        throw new Error(`view ${v.name}: two apps declare different specs (${seen.root}, ${dir})`);
    }
  }
  const requiredViews: string[] = bundleViews(manifests);
  const issues = viewIssues(requiredViews, catalog, o.target);
  if (issues.length) throw new Error(issues.map((issue) => issue.message).join('\n'));
  const linkedViews = catalog.filter((v) => installedViews(v.root, [v], o.target).length).map((v) => v.name);
  const views = [...new Set([...requiredViews, ...linkedViews])].sort().flatMap((name) => {
    const spec = catalog.find((v) => v.name === name);
    const unit = spec && appViewUnit(spec.root, spec, o.target);
    // The host itself has the views of @bake-native/core.
    const builtIn = spec?.source !== 'app' && spec?.targets.includes(o.target);
    if (!spec || (!unit && !builtIn))
      throw new Error(
        `The bundle requires ${name}. Restore its view spec and ${o.target} implementation, or rebuild the bundle without this view.`,
      );
    for (const { file, manifest } of manifests) {
      const required = manifest.requires?.views?.[name];
      if (required !== undefined && required !== spec.signature) {
        throw new Error(
          `${file} requires ${name} signature ${required}, but its current spec provides ${spec.signature}. Rebuild the bundle with the current spec or restore the matching implementation and spec.`,
        );
      }
    }
    return unit ? [{ name, signature: spec.signature, unit }] : [];
  });
  const appModuleCalls = bundleAppModules(manifests);
  // The app modules (native/<name>): the root's and each bundle's app (<app>/dist/<target>), so one
  // host can show several apps (a catalog of bundles). Their specs give the generated contracts;
  // every one with an implementation here is copied into the registration, called by a bundle or not.
  const called = new Set([
    ...names,
    ...appModuleCalls.required,
    ...appModuleCalls.optional,
    ...manifests.flatMap(({ manifest }) =>
      Object.keys(manifest.requires?.native ?? {}).map((key) => key.split('.')[0]),
    ),
  ]);
  const specs = new Map<string, ModuleSpec>();
  const app: ReturnType<typeof appModuleSources> = [];
  for (const dir of [...new Set([root, ...bundles.map((b) => resolve(b, '..', '..'))])]) {
    for (const [name, spec] of appModuleSpecs(dir)) {
      const seen = specs.get(name);
      if (seen && JSON.stringify(seen) !== JSON.stringify(spec))
        throw new Error(`native.${name}: two apps declare different specs (${dir})`);
      specs.set(name, spec);
    }
    for (const m of appModuleSources(
      appModules(dir).filter((m) => m.kind !== 'view' && (m.platforms.includes(o.target) || called.has(m.module))),
      dir,
      o.target,
    ))
      if (!app.some((a) => a.module === m.module)) app.push(m);
  }
  if (specs.size) {
    const sigs = memberSignatures(specsSchema([...specs.values()]), specs.keys());
    for (const { file, manifest } of manifests) {
      const reqNative = manifest.requires?.native;
      if (!reqNative || typeof reqNative !== 'object') continue;
      for (const [key, required] of Object.entries<string>(reqNative)) {
        const modName = key.split('.')[0]!;
        if (!specs.has(modName)) continue;
        const have = sigs[key];
        if (have === undefined) {
          throw new Error(
            `${file} requires native.${key} (${required}), which is no longer in ${modName}.native.ts. Rebuild the bundle with the current spec or restore the member.`,
          );
        }
        if (have !== required) {
          throw new Error(
            `${file} requires native.${key} signature ${required}, but its current spec provides ${have}. Rebuild the bundle with the current spec or restore the matching spec.`,
          );
        }
      }
    }
  }
  const host = greenfieldHost(root, o.target);
  const customViews = appModuleSources(appViewModules(root), root, o.target);
  if (windowsPrebuiltPlugin) {
    const rustCustomViews = customViews.filter((view) =>
      view.files.some((f) => f.path.endsWith('.rs') && classify(f.path).role === 'impl' && desktopViewDefinition(f.text)),
    );
    if (intl || rustCustomViews.length || views.length) {
      throw new Error(
        '--bakenative is required for windows when linking custom Rust views or FormatJS Intl (standard apps and custom native module plugins build without --bakenative).',
      );
    }
    const pluginApp = app.filter(
      (m) => specs.has(m.module) && targetFiles(m.files, 'windows').length > 0,
    );
    const units = appUnits('windows', pluginApp);
    const crates = targetNativeDeps('windows', units, []).all.windows?.crates ?? [];
    const pluginOut = join(out, 'plugin/crate');
    const pluginFiles = desktopPluginFiles('windows', units, specs, crates, pluginOut, appId);
    if (pluginFiles.length) {
      writeCleanTree(pluginOut, pluginFiles, ['Cargo.lock']);
    } else if (existsSync(pluginOut)) {
      rmSync(pluginOut, { recursive: true, force: true });
    }
    log(
      `✓ ${relative(process.cwd(), pluginFiles.length ? pluginOut : out) || '.'}  windows (prebuilt plugin): ${units.map((u) => u.module).join(', ') || 'no custom native modules'}`,
    );
    return;
  }
  const { written } = writeRegistration(
    out,
    registrationFiles(o.target, {
      desktopHost: host === 'desktop',
      customViews,
      intl: intl && (await intlSdk(root, o.target, intl)),
      intlLibrary: intlLibraryFiles,
      bakenative,
      prebuilt: !!prebuilt,
      views,
      minSdk,
      iosMinimumOSVersion: extra?.iosMinimumOSVersion,
      permissions: extra?.permissions,
      app,
      appModules: appModuleCalls,
      specs,
      out,
      appId,
    }),
  );
  if (host === 'mobile' || host === 'prebuilt-ios') {
    const mobile = greenfieldModuleFiles(o.target, app, specs, customViews);
    const result = writeRegistration(join(out, 'greenfield'), mobile);
    written.push(...result.written.map((path) => `greenfield/${path}`));
  }
  // A Swift package declared `from` a version: this package's Package.resolved must pin it.
  if (FAMILY[o.target] === 'apple') {
    const unpinned = unpinnedPackages(
      out,
      targetNativeDeps(o.target, app, views).all.apple,
      relative(process.cwd(), out) || '.',
    );
    if (unpinned.length)
      throw new Error(
        unpinned
          .map((f: { file: string; line: number; message: string }) => `${f.file}:${f.line}: ${f.message}`)
          .join('\n'),
      );
  }
  if (prebuilt) log(`✓ ${prebuilt}`);
  log(
    `✓ ${relative(process.cwd(), out) || '.'}  ${o.target}: ${names.length ? `built-in ${names.join(', ')}` : 'no built-in modules called'}${app.length ? `; app modules ${app.map((m) => m.module).join(', ')}` : ''}${views.length ? `; views ${views.map((v) => v.name).join(', ')}` : ''}${written.length ? ` (${written.length} written)` : ' (unchanged)'}`,
  );
}

export function nativeGen(o: Extract<InferValue<typeof native>, { command: 'native gen' }>) {
  const specFiles = o.spec.map((s) => resolve(s));
  for (const file of specFiles) {
    if (
      file.endsWith('.view.json') ||
      (existsSync(file) && /\bextends\s+NativeView\b/.test(readFileSync(file, 'utf8')))
    ) {
      throw new Error(`${file} is a native view spec; run \`bake view gen\` instead of \`bake module gen\`.`);
    }
  }
  const { written, stale } = generateSpecs(specFiles, {
    out: o.out ? resolve(o.out) : undefined,
    langs: o.lang.length ? [...o.lang] : undefined,
    swiftImports: o.swiftImport.length ? [...o.swiftImport] : undefined,
    kotlinPackage: o.kotlinPackage,
    rustCrate: o.rustCrate,
    check: o.check,
  });
  if (o.check && stale.length) {
    console.error(`generated module files are stale (run bake module gen): ${stale.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  if (!o.check) {
    if (written.length) for (const w of written) console.log(`✓ ${w}`);
    else console.log(`✓ ${specFiles.length} spec${specFiles.length === 1 ? '' : 's'} (unchanged)`);
  }
}

export async function nativeViewGen(o: Extract<InferValue<typeof native>, { command: 'native view gen' }>) {
  const stale: string[] = [];
  for (const spec of o.spec) {
    const file = resolve(spec);
    const v = readViewSpec(readFileSync(file, 'utf8'), relative(process.cwd(), file).replaceAll('\\', '/'));
    const dir = dirname(file);
    const inNative = basename(dirname(dir)) === 'native';
    const custom = inNative && basename(dir) !== 'views' && file.endsWith('.native.ts');
    const root = o.root ? resolve(o.root) : inNative ? resolve(dir, '../..') : process.cwd();
    const config = await loadBakeConfig(root);
    const renderer = config?.config.renderer ?? viewRenderer(root, custom ? 'react' : 'octane');
    const out = o.out ? resolve(o.out) : join(dir, 'generated');
    const relativeWeb = relative(out, join(dir, `${v.name}.web.js`)).replaceAll('\\', '/');
    const web = relativeWeb.startsWith('.') ? relativeWeb : `./${relativeWeb}`;
    const clientFiles = !custom && !v.element ? (await loadRendererCompiler(root, renderer)).viewFiles : undefined;
    const files = custom
      ? [
          customViewBinding(
            v,
            file,
            out,
            renderer,
            config?.targets?.includes('web') ?? existsSync(join(dir, `${v.name}.web.ts`)),
          ),
        ]
      : viewFiles(v, { clientFiles, source: basename(file), web, targets: config?.targets });
    for (const f of files) {
      const dest = join(out, f.path);
      // Line endings are not content (a checkout with core.autocrlf has CRLF files).
      const same = existsSync(dest) && readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') === f.text;
      if (o.check) {
        if (!same) stale.push(relative(process.cwd(), dest));
        continue;
      }
      if (!same) {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, f.text);
      }
    }
    if (!o.check)
      console.log(`✓ ${relative(process.cwd(), out) || '.'}  ${v.name} (${v.tag}, signature ${v.signature})`);
  }
  if (stale.length) {
    console.error(`generated view files are stale (run bake view gen): ${stale.join(', ')}`);
    process.exitCode = 1;
  }
}

/** The spec-first layout (templates/module): <Name>.native.ts and the implementations of `targets`. */
export function nativeNewSpec(name: string, { dir, targets, pkg }: { dir: string; targets: string[]; pkg: string }) {
  const snake = specSnake(name);
  const kebab = snake.replaceAll('_', '-');
  const want: Record<string, string[]> = {
    '__NAME__.native.ts': [],
    '__NAME__.swift': ['ios', 'mac'],
    '__NAME__Tests.swift': ['ios', 'mac'],
    '__NAME__.kt': ['android'],
    '__NAME__Test.kt': ['android'],
    '__SNAKE__.rs': ['windows'],
    '__NAME__.web.ts': ['web'],
  };
  const files = Object.entries(want)
    .filter(([, t]) => !t.length || t.some((x) => targets.includes(x)))
    .map(([tpl]) => tpl);
  const out = files.map((tpl) => join(dir, tpl.replace('__NAME__', name).replace('__SNAKE__', snake)));
  for (const f of out) if (existsSync(f)) throw new Error(`${f} exists`);
  mkdirSync(dir, { recursive: true });
  files.forEach((tpl, i) => {
    const text = readFileSync(join(templates, 'module', tpl), 'utf8')
      .replaceAll('__NAME__', name)
      .replaceAll('__KEBAB__', kebab)
      .replaceAll('__SNAKE__', snake)
      .replaceAll('__PACKAGE__', pkg);
    writeFileSync(out[i], text.replace(/\r\n/g, '\n'));
    console.log(`✓ ${relative(process.cwd(), out[i])}`);
  });
  console.log(
    `Edit ${name}.native.ts first, then match each implementation to its generated contract. Run bake check.`,
  );
  return out;
}

export async function nativeNew({
  name,
  platform,
  ...o
}: Extract<InferValue<typeof native>, { command: 'native new' }>) {
  const root = resolve(o.root);
  const config = await loadBakeConfig(root);
  const kebab = specSnake(name).replaceAll('_', '-');
  const dir = o.dir !== undefined ? resolve(root, o.dir) : join(root, 'native', kebab);
  if (['NativeModule', 'NativeModules', 'Promise'].includes(name))
    throw new Error(`${name} is reserved. Choose a different module name.`);
  if (dir === join(root, 'native/views') || dir === join(root, 'native/generated'))
    throw new Error(`${dir} is reserved. Choose a different module directory.`);
  const all = (config?.targets as string[] | undefined) ?? ['web', 'ios', 'android', 'mac', 'windows'];
  const only: Record<string, string[]> = {
    apple: ['ios', 'mac'],
    ios: ['ios'],
    mac: ['mac'],
    android: ['android'],
    windows: ['windows'],
    web: ['web'],
  };
  const targets = platform === 'all' ? all : only[platform];
  const pkg = o.kotlinPackage ?? `bakenative.app.${kebab.replaceAll('-', '_')}`;
  nativeNewSpec(name, { dir, targets, pkg });
}
