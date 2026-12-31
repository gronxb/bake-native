import { unitPath, type WindowsCrate } from '../deps/types.ts';
import { rustFieldType, rustId, rustTrait } from '../specs/rust.ts';
import { snake, upperCamel, type ModuleSpec, type ModuleSpecField } from '../specs/types.ts';
import { desktopModuleFiles } from './app-directories.ts';
import {
  DESKTOP_PLUGIN_WINDOWS_ABI_RS,
  DESKTOP_PLUGIN_WINDOWS_MODULES_RS,
} from './desktop-plugin-windows-runtime.ts';
import type { AppModuleUnit } from './types.ts';

function fields(items: ModuleSpecField[], visibility: string) {
  return items
    .map(
      (f) =>
        `${f.optional ? '#[serde(default, skip_serializing_if = "Option::is_none")] ' : ''}${visibility}${rustId(f.name)}: ${rustFieldType(f)}`,
    )
    .join(', ');
}

function windowsPluginSpec(spec: ModuleSpec): string {
  const derive = '#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]';
  const lines = [
    '#![allow(non_snake_case, dead_code, unused_imports)]',
    'use crate::modules::*;',
    'use std::collections::HashMap;',
  ];
  for (const e of spec.enums)
    lines.push(
      derive,
      `pub enum ${e.name} { ${e.values.map((v) => `#[serde(rename = ${JSON.stringify(v)})] ${upperCamel(v)}`).join(', ')} }`,
    );
  for (const r of spec.records) lines.push(derive, `pub struct ${r.name} { ${fields(r.fields, 'pub ')} }`);
  for (const u of spec.unions)
    lines.push(
      derive,
      `#[serde(tag = "${u.tag}")] pub enum ${u.name} { ${u.cases.map((c) => `#[serde(rename = ${JSON.stringify(c.value)})] ${upperCamel(c.value)} { ${fields(c.fields, '')} }`).join(', ')} }`,
    );
  lines.push(rustTrait(spec));
  lines.push(`pub fn definition(module: impl ${spec.name}Spec) -> PluginModule {
    let module = std::sync::Arc::new(module);
    let mut def = PluginModule::new("${spec.name}");`);
  for (const m of spec.members) {
    const method = rustId(snake(m.name));
    if (m.kind === 'constant') {
      lines.push(`    def = def.constant("${m.name}", encode(module.${method}()));`);
      continue;
    }
    lines.push('    {', '        let module = module.clone();');
    if (m.kind === 'event') {
      const emit = m.returns.t === 'void' ? 'move || sink(encode(()))' : 'move |v| sink(encode(v))';
      lines.push(
        `        def = event(def, "${m.name}", "${spec.name}.${m.name}", move |sink| module.${method}(Box::new(${emit})));`,
      );
    } else {
      const args = m.params.map((_, i) => `argument(args, ${i})?`).join(', ');
      const required = m.params.filter((p) => !p.optional).length;
      const async = m.kind === 'asyncFunction';
      const count = `${required}..=${m.params.length}`;
      const call = `module.${method}(${args}).map(encode)`;
      lines.push(
        `        def = function(def, "${m.name}", ${async}, ${count}, move |${args ? 'args' : '_'}| ${call});`,
      );
    }
    lines.push('    }');
  }
  lines.push(
    '    def',
    '}',
    '',
    '#[cfg(test)]',
    `pub(crate) fn ${snake(spec.name)}_module(module: impl ${spec.name}Spec) -> PluginModule {
    definition(module)
}`,
  );
  return lines.join('\n') + '\n';
}

function formatCrateDep(dep: WindowsCrate, outDir?: string): string {
  const parts: string[] = [];
  if (dep.version) {
    const pinned = dep.version.startsWith('=') ? dep.version : `=${dep.version}`;
    parts.push(`version = ${JSON.stringify(pinned)}`);
  }
  if (dep.path) {
    const rel = outDir ? unitPath(outDir, dep.path) : dep.path.replaceAll('\\', '/');
    parts.push(`path = ${JSON.stringify(rel)}`);
  }
  if (dep.features?.length) {
    const unique = [...new Set(dep.features)].sort();
    parts.push(`features = [${unique.map((f) => JSON.stringify(f)).join(', ')}]`);
  }
  if (dep.defaultFeatures === false) parts.push('default-features = false');
  return `${dep.name} = { ${parts.join(', ')} }`;
}

/**
 * Generate a standalone zero-GPUI Rust `cdylib` crate compiled into `bake_app_modules.dll` for
 * Windows prebuilt GPUI dynamic plugin loading (zero `bake-host-gpui` / Hermes / `--bakenative`).
 */
export function desktopPluginWindowsFiles(
  units: readonly AppModuleUnit[],
  specs: Map<string, ModuleSpec>,
  extraCrates: readonly WindowsCrate[] = [],
  outDir?: string,
  appId?: string,
): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [
    { path: 'src/modules.rs', text: DESKTOP_PLUGIN_WINDOWS_MODULES_RS },
    { path: 'src/plugin_abi.rs', text: DESKTOP_PLUGIN_WINDOWS_ABI_RS },
    ...desktopModuleFiles('windows', 'src/', units, appId),
  ];

  const manifest: { name: string; members: { name: string; kind: string }[] }[] = [];
  const declarations: string[] = [];
  const matchArms: string[] = [];

  for (const [index, unit] of units.entries()) {
    const spec = specs.get(unit.module);
    if (!spec) {
      throw new Error(`Missing module spec for desktop plugin module ${unit.module}`);
    }
    const specMod = `${snake(unit.module)}_spec`;
    const implEntry = unit.files[0]!;
    for (const source of unit.files) {
      files.push({ path: `src/app/${unit.name}/${source.path}`, text: source.text });
    }
    files.push({ path: `src/${specMod}.rs`, text: windowsPluginSpec(spec) });
    declarations.push(`#[path = ${JSON.stringify(`app/${unit.name}/${implEntry.path}`)}] mod ${unit.rust};`);
    declarations.push(`mod ${specMod};`);
    matchArms.push(`        ${index} => Some(${specMod}::definition(${unit.rust}::${unit.module}Module::default())),`);
    manifest.push({
      name: spec.name,
      members: spec.members.map((m) => ({ name: m.name, kind: m.kind })),
    });
  }

  const serdeFeatures = new Set(['derive']);
  const serdeJsonFeatures = new Set<string>();
  const otherDeps: string[] = [];
  const seenDeps = new Set(['serde', 'serde_json']);
  for (const dep of extraCrates) {
    if (dep.name === 'serde') {
      for (const f of dep.features ?? []) serdeFeatures.add(f);
      continue;
    }
    if (dep.name === 'serde_json') {
      for (const f of dep.features ?? []) serdeJsonFeatures.add(f);
      continue;
    }
    if (seenDeps.has(dep.name)) continue;
    seenDeps.add(dep.name);
    otherDeps.push(formatCrateDep(dep, outDir));
  }
  const depLines = [
    `serde = { version = "1", features = [${[...serdeFeatures].sort().map((f) => JSON.stringify(f)).join(', ')}] }`,
    serdeJsonFeatures.size
      ? `serde_json = { version = "1", features = [${[...serdeJsonFeatures].sort().map((f) => JSON.stringify(f)).join(', ')}] }`
      : 'serde_json = "1"',
    ...otherDeps,
  ];

  files.push({
    path: 'Cargo.toml',
    text: `[package]
name = "bake_app_modules"
version = "0.1.0"
edition = "2024"
publish = false

[lib]
name = "bake_app_modules"
crate-type = ["cdylib"]

[dependencies]
${depLines.join('\n')}
`,
  });

  files.push({
    path: 'src/lib.rs',
    text: `// Generated by @bake-native/codegen for bake_app_modules.dll.
extern crate self as bake_runtime;

${units.length ? 'pub mod app_directories;\npub mod file_address;\n' : ''}pub mod modules;
mod plugin_abi;
${declarations.join('\n')}

pub(crate) const PLUGIN_MANIFEST_JSON: &str = ${JSON.stringify(JSON.stringify(manifest))};

pub(crate) fn create_plugin_module(index: usize) -> Option<modules::PluginModule> {
    match index {
${matchArms.join('\n')}
        _ => None,
    }
}
`,
  });

  return files;
}
