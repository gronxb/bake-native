import type { ModuleSpec } from '../specs/types.ts';
import { greenfieldMacFiles } from './greenfield-mac.ts';
import { greenfieldWindowsFiles } from './greenfield-windows.ts';
import type { AppModuleUnit } from './types.ts';

/** The GPUI templates include registry.rs even when the bundle uses no modules. */
export function greenfieldDesktopFiles(
  target: string,
  modules: readonly AppModuleUnit[],
  specs: Map<string, ModuleSpec>,
  appId?: string,
) {
  if (!modules.length)
    return [
      { path: 'gpui/registry.rs', text: 'fn registry_modules() -> Vec<bake_host_gpui::ModuleDefinition> { vec![] }\n' },
    ];
  return target === 'mac' ? greenfieldMacFiles(modules, specs, appId) : greenfieldWindowsFiles(modules, specs, appId);
}
