import { linkedSurface } from './linked-surface.ts';
import { swiftSpec } from '../specs/swift.ts';
import type { ModuleSpec } from '../specs/types.ts';
import { desktopModuleFiles } from './app-directories.ts';
import type { AppModuleUnit } from './types.ts';

/** Swift and Rust dispatch tables share spec order, including constants and subscriptions. */
export function greenfieldMacFiles(auto: readonly AppModuleUnit[], specs: Map<string, ModuleSpec>, appId?: string) {
  const files = desktopModuleFiles('mac', 'gpui/swift/', auto, appId);
  const modules = auto.map((unit, index) => {
    const { module, files: sources } = unit;
    const spec = specs.get(module)!;
    for (const [i, source] of sources.entries())
      files.push({ path: `gpui/swift/${module}_${i}.swift`, text: source.text });
    files.push({ path: `gpui/swift/${module}Spec.swift`, text: swiftSpec(spec, { imports: [] }) });
    const members = spec.members.map((m) => `("${m.name}", "${m.kind}")`);
    return linkedSurface(unit, `swift_module(${index}, "${module}", &[${members.join(', ')}])`);
  });
  files.push({
    path: 'gpui/swift/Registry.swift',
    text: `@MainActor func registryModule(_ index: Int) -> any BakeNativeModule {
  switch index {
${auto.map((m, i) => `  case ${i}: return ${m.module}Module()`).join('\n')}
  default: preconditionFailure("Unknown registry module")
  }
}
`,
  });
  files.push({
    path: 'gpui/registry.rs',
    text: `mod swift_registry {
    include!(env!("BAKE_MAC_REGISTRY"));
}

fn registry_modules() -> Vec<bake_host_gpui::ModuleDefinition> {
    use swift_registry::swift_module;
    vec![${modules.join(',\n')}]
}
`,
  });
  return files;
}
