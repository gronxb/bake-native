import type { WindowsCrate } from '../deps/types.ts';
import type { ModuleSpec } from '../specs/types.ts';
import { desktopPluginMacFiles } from './desktop-plugin-mac.ts';
import { desktopPluginWindowsFiles } from './desktop-plugin-windows.ts';
import type { AppModuleUnit } from './types.ts';

/**
 * Generate the dynamic native module plugin sources (`bake_desktop_plugin_v1`) for the prebuilt
 * GPUI desktop host (`mac` Swift `.dylib` or `windows` standalone Rust `cdylib`). `appId` names the folders
 * its modules store files in (app-directories.ts); without it nothing they store is kept.
 */
export function desktopPluginFiles(
  target: 'mac' | 'windows',
  units: readonly AppModuleUnit[],
  specs: Map<string, ModuleSpec>,
  extraCrates: readonly WindowsCrate[] = [],
  outDir?: string,
  appId?: string,
): { path: string; text: string }[] {
  if (!units.length) return [];
  return target === 'mac'
    ? desktopPluginMacFiles(units, specs, appId)
    : desktopPluginWindowsFiles(units, specs, extraCrates, outDir, appId);
}
