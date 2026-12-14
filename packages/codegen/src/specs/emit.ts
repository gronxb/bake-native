import { appModuleNames } from '@bake-native/compiler';
import { appModules } from '../registry/lock.ts';
import { kotlinSpec } from './kotlin.ts';
import { parseModuleSpec } from './parse.ts';
import { rustSpec } from './rust.ts';
import { swiftBakeNativeImports, swiftSpec } from './swift.ts';
import {
  ModuleSpecError,
  kebabName,
  lcFirst,
  snake,
  type ModuleSpec,
  type SpecFs,
} from './types.ts';
import { webSpec } from './web.ts';

/** Every file of one spec: [{ path, text }] (`langs`: which ones). */
export function specFiles(
  spec: ModuleSpec,
  {
    source,
    swiftImports,
    kotlinPackage = 'com.bakenative.generated',
    rustCrate,
    langs = ['swift', 'kotlin', 'rust'],
  }: {
    source?: string;
    swiftImports?: string[];
    kotlinPackage?: string;
    rustCrate?: string;
    langs?: string[];
  } = {},
): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  if (langs.includes('swift'))
    out.push({ path: `${spec.name}Spec.swift`, text: swiftSpec(spec, { source, imports: swiftImports }) });
  if (langs.includes('kotlin'))
    out.push({ path: `${spec.name}Spec.kt`, text: kotlinSpec(spec, kotlinPackage, { source }) });
  if (langs.includes('rust'))
    out.push({ path: `${snake(spec.name)}_spec.rs`, text: rustSpec(spec, { source, crate: rustCrate }) });
  if (langs.includes('web')) out.push({ path: `${spec.name}Spec.js`, text: webSpec(spec, { source }) });
  return out;
}

export { snake as specSnake };

function defaultFs(): SpecFs {
  // Lazy: the generator itself is pure and runs in tests without a file system.
  const req = ((globalThis.process as any)?.getBuiltinModule ?? (() => null)) as (id: string) => any;
  const nodeFs = req('node:fs');
  const nodePath = req('node:path');
  return {
    read: (f: string) => nodeFs.readFileSync(f, 'utf8'),
    exists: (f: string) => nodeFs.existsSync(f),
    list: (d: string) => nodeFs.readdirSync(d),
    write: (f: string, t: string) => {
      nodeFs.mkdirSync(nodePath.dirname(f), { recursive: true });
      nodeFs.writeFileSync(f, t);
    },
    join: nodePath.join,
    dirname: nodePath.dirname,
    rel: (f: string) => nodePath.relative(process.cwd(), f) || f,
  };
}

/**
 * Generates the files of each spec into `out` (default: `generated/` next to the spec). With
 * `check`, writes nothing and returns the stale files. Line endings are not content.
 * Returns { written, stale, specs } (paths relative to the current directory).
 */
export function generateSpecs(
  files: readonly string[],
  {
    out,
    langs,
    swiftImports,
    kotlinPackage,
    rustCrate,
    check = false,
    fs = defaultFs(),
  }: {
    out?: string;
    langs?: string[];
    swiftImports?: string[];
    kotlinPackage?: string;
    rustCrate?: string;
    check?: boolean;
    fs?: SpecFs;
  } = {},
): { written: string[]; stale: string[]; specs: ModuleSpec[] } {
  const written: string[] = [];
  const stale: string[] = [];
  const specs: ModuleSpec[] = [];
  for (const file of files) {
    const source = file.replace(/\\/g, '/').split('/').pop() ?? file;
    const spec = parseModuleSpec(fs.read(file), source);
    specs.push(spec);
    const dir = out ?? fs.join(fs.dirname(file), 'generated');
    for (const f of specFiles(spec, { source, swiftImports, kotlinPackage, rustCrate, langs })) {
      const dest = fs.join(dir, f.path);
      const same = fs.exists(dest) && fs.read(dest).replace(/\r\n/g, '\n') === f.text;
      if (same) continue;
      if (check) {
        stale.push(fs.rel(dest));
        continue;
      }
      fs.write(dest, f.text);
      written.push(fs.rel(dest));
    }
  }
  return { written, stale, specs };
}

/**
 * The app's module specs: every `native/<name>/<Module>.native.ts` (appModules:
 * registry modules from `bake add` and the app's own), parsed, by module name. Throws a
 * ModuleSpecError for a malformed one.
 */
export function appModuleSpecs(root: string, fs: SpecFs = defaultFs()): Map<string, ModuleSpec> {
  const out = new Map<string, ModuleSpec>();
  for (const m of appModules(root)) {
    if (m.kind === 'view') continue;
    const spec = m.files.find((f) => f.role === 'spec');
    if (!spec) continue;
    const parsed = parseModuleSpec(fs.read(fs.join(m.dir, spec.path)), `native/${m.name}/${spec.path}`);
    out.set(parsed.name, parsed);
  }
  return out;
}

/**
 * The app modules the bundles call, with their specs: [{ spec, optional }] sorted by name.
 * Throws (naming each) for a module without a spec: its glue and its registration come from it.
 */
export function calledSpecs(
  specs: Map<string, ModuleSpec>,
  used: { required?: readonly string[]; optional?: readonly string[] } = { required: [], optional: [] },
): { spec: ModuleSpec; optional: boolean }[] {
  // The runtime's own modules (Platform, Storage, Haptics) are registered by every host.
  const required = new Set<string>(appModuleNames(used.required ?? []));
  const names: string[] = appModuleNames([...(used.required ?? []), ...(used.optional ?? [])]);
  const missing = names.filter((n) => !specs.has(n));
  if (missing.length) {
    throw new ModuleSpecError(
      'native',
      0,
      missing
        .map(
          (n) =>
            `native.${n}: the app calls this module and there is no spec for it; declare it in native/${kebabName(n)}/${n}.native.ts (bake module new ${n})`,
        )
        .join('\n'),
    );
  }
  return names.map((n) => ({ spec: specs.get(n)!, optional: !required.has(n) }));
}

const label = (name: string): string => lcFirst(name);

/**
 * The registration of the app's own modules and their glue, per host family: [{ path, text }]
 * relative to the registration directory (.bake/native/<target>). `called`: calledSpecs(...).
 */
export function appModuleFiles(
  family: string,
  target: string,
  called: { spec: ModuleSpec; optional: boolean }[],
  contracts: ModuleSpec[] = called.map((c) => c.spec),
): { path: string; text: string }[] {
  const listed = called.map((c) => (c.optional ? `${c.spec.name} (optional)` : c.spec.name)).join(', ') || 'none';
  const source = (s: ModuleSpec) => `native/${kebabName(s.name)}/${s.name}.native.ts`;
  if (family === 'apple') {
    const host = target === 'ios' ? 'BakeNativeKit' : 'BakeNativeCore';
    const params = called
      .map((c) => `${label(c.spec.name)}: ${c.optional ? `(any ${c.spec.name}Spec)? = nil` : `any ${c.spec.name}Spec`}`)
      .join(', ');
    const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead. Add this file to the app target.
${swiftBakeNativeImports([host])}import BakeNativeAppModules

/// Every native module the bundles call, as the registry a screen takes:
/// \`BakeNativeView(..., modules: BakeNativeBundleModules.root(...))\`. It holds the modules the generated
/// code creates itself (\`entries\`: the first-party and registry modules, fresh for each root) and
/// the app's own, which the host creates (their initializers take what they need) and passes here:
/// one the bundles call unguarded is a required parameter, so leaving it out does not compile.
/// Their contracts (\`<Name>Spec\`) are in BakeNativeAppModules. Shadows the package's
/// first-party-only one.
enum BakeNativeBundleModules {
  static var entries: [BakeNativeModuleEntry] { BakeNativeAppModules.entries }

  static func root(${params}) -> BakeNativeModuleRegistry {
    let registry = BakeNativeModuleRegistry(entries: entries)${called.length ? `\n    let modules: [BakeNativeModule?] = [${called.map((c) => label(c.spec.name)).join(', ')}]\n    registry.register(contentsOf: modules.compactMap { $0 })` : ''}
    return registry
  }
}
`;
    return [
      { path: 'BakeNativeBundleModules.swift', text },
      ...contracts.map((sp) => ({
        path: `Sources/BakeNativeAppModules/Specs/${sp.name}Spec.swift`,
        text: swiftSpec(sp, { source: source(sp), imports: [host] }),
      })),
    ];
  }
  if (family === 'android') {
    const dir = 'src/main/kotlin/com/bakenative/generated';
    const params = called
      .map((c) => `${label(c.spec.name)}: ${c.spec.name}Spec${c.optional ? '? = null' : ''}`)
      .join(', ');
    const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead.
package com.bakenative.generated

import com.bakenative.modules.BakeNativeModule

/**
 * The app's own modules the bundles call: the host creates them (their constructors take what
 * they need) and registers them on a root, \`bakeNativeView.modules.registerAll(BakeNativeBundleModules.root(...))\`
 * before \`load\`. One the bundles call unguarded is a required parameter.
 */
object BakeNativeBundleModules {
    @JvmStatic fun root(${params}): List<BakeNativeModule> = listOfNotNull(${called.map((c) => label(c.spec.name)).join(', ')})
}
`;
    return [
      { path: `${dir}/BakeNativeBundleModules.kt`, text },
      ...contracts.map((sp) => ({
        path: `${dir}/${sp.name}Spec.kt`,
        text: kotlinSpec(sp, 'com.bakenative.generated', { source: source(sp) }),
      })),
    ];
  }
  const params = called
    .map((c) => `${snake(c.spec.name)}: ${c.optional ? `Option<impl ${c.spec.name}Spec>` : `impl ${c.spec.name}Spec`}`)
    .join(', ');
  const body = called
    .map((c) =>
      c.optional
        ? `    if let Some(m) = ${snake(c.spec.name)} { out.push(${snake(c.spec.name)}_module(m)); }\n`
        : `    out.push(${snake(c.spec.name)}_module(${snake(c.spec.name)}));\n`,
    )
    .join('');
  const text = `// Generated by \`bake native link\` from the app's own modules its ${target} bundles call
// (manifest.json requires.nativeModules, requires.optionalNativeModules): ${listed}.
// Do not edit; rebuild the app instead.
#![allow(unused_imports, unused_mut)]

use std::sync::Arc;

use bake_runtime::modules::NativeModule;
${called.map((c) => `pub use crate::${snake(c.spec.name)}_spec::*;\n`).join('')}
/// The app's own modules the bundles call: the host creates them and registers them on a root
/// (\`for m in bundle_modules::root(...) { options.modules.register_arc(m) }\`). One the bundles call
/// unguarded is a required parameter.
pub fn root(${params}) -> Vec<Arc<dyn NativeModule>> {
    let mut out: Vec<Arc<dyn NativeModule>> = Vec::new();
${body}    out
}
`;
  return [
    { path: 'bundle_modules.rs', text },
    ...contracts.map((sp) => ({ path: `${snake(sp.name)}_spec.rs`, text: rustSpec(sp, { source: source(sp) }) })),
  ];
}
