import { linkedSurface } from './linked-surface.ts';
import { rustFieldType, rustId, rustTrait } from '../specs/rust.ts';
import { snake, upperCamel, type ModuleSpec, type ModuleSpecField } from '../specs/types.ts';
import { desktopModuleFiles } from './app-directories.ts';
import { WINDOWS_MODULES_RS } from './greenfield-windows-runtime.ts';
import type { AppModuleUnit } from './types.ts';

/** Compile each linked implementation against the same generated trait as a standalone Rust spec. */
export function greenfieldWindowsFiles(auto: readonly AppModuleUnit[], specs: Map<string, ModuleSpec>, appId?: string) {
  const declarations = auto.map(
    (m) =>
      `#[path = ${JSON.stringify(`../app/${m.name}/${m.files[0]!.path}`)}] mod ${m.rust};\nmod ${snake(m.module)}_spec;`,
  );
  const entries = auto.map((m) =>
    linkedSurface(m, `${snake(m.module)}_spec::definition(${m.rust}::${m.module}Module::default())`),
  );
  return [
    { path: 'gpui/modules.rs', text: WINDOWS_MODULES_RS },
    ...desktopModuleFiles('windows', 'gpui/', auto, appId),
    {
      path: 'gpui/registry.rs',
      text: `extern crate self as bake_runtime;
${auto.length ? 'mod app_directories;\nmod file_address;\n' : ''}mod modules;
${declarations.join('\n')}

fn registry_modules() -> Vec<bake_host_gpui::ModuleDefinition> {
    vec![${entries.join(', ')}]
}
`,
    },
    ...auto.map((m) => ({ path: `gpui/${snake(m.module)}_spec.rs`, text: windowsSpec(specs.get(m.module)!) })),
  ];
}

function fields(items: ModuleSpecField[], visibility: string) {
  return items
    .map(
      (f) =>
        `${f.optional ? '#[serde(skip_serializing_if = "Option::is_none")] ' : ''}${visibility}${rustId(f.name)}: ${rustFieldType(f)}`,
    )
    .join(', ');
}

function windowsSpec(spec: ModuleSpec) {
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
  const testCalls: string[] = [];
  lines.push(`pub fn definition(module: impl ${spec.name}Spec) -> bake_host_gpui::ModuleDefinition {
    let module = std::sync::Arc::new(module);
    let mut def = bake_host_gpui::ModuleDefinition::new("${spec.name}");`);
  for (const m of spec.members) {
    const method = rustId(snake(m.name));
    if (m.kind === 'constant') {
      lines.push(`    def = def.constant("${m.name}", encode(module.${method}()));`);
      testCalls.push(`        (false, "${m.name}", 0) => Ok(encode(module.${method}())),`);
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
      testCalls.push(`        (${async}, "${m.name}", ${count}) => ${call},`);
    }
    lines.push('    }');
  }
  lines.push(
    '    def',
    '}',
    `
#[cfg(test)]
pub(crate) fn ${snake(spec.name)}_module(module: impl ${spec.name}Spec) -> TestModule {
    TestModule(Box::new(move |worker, name, args| match (worker, name, args.len()) {
${testCalls.join('\n')}
        _ => Err(ModuleError::new("E_ARGUMENT", format!("invalid call to {name}"))),
    }))
}
`,
  );
  return lines.join('\n');
}
