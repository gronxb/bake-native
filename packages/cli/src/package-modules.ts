// The native modules of an app that a feature package leaves to the host app.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { appModules } from '@bake-native/codegen';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import type { PackageConfig } from './package.ts';
import { readSwiftModules, type RegisteredModule, type SwiftSource } from './swift-modules.ts';
import { listFiles } from './xcframework.ts';

/** Every iOS and Android host has these built in, so a package needs no code for them. */
const BUILT_IN = new Set<string>([...FIRST_PARTY_MODULES, 'Haptics']);

/** The Swift that `bake package ios` compiles in from the `modules` folder of package.json. */
function packagedSwift(modulesDir?: string | null): SwiftSource[] {
  if (!modulesDir || !existsSync(modulesDir)) return [];
  return listFiles(modulesDir, '.swift')
    .filter((file) => !/Tests?\.swift$/.test(file))
    .map((file) => ({ file: relative(modulesDir, file).replaceAll('\\', '/'), text: readFileSync(file, 'utf8') }));
}

/**
 * The module classes in the `modules` folder, which the generated entry point creates and registers. A class that it
 * cannot create stops the build, unless package.json leaves the module to the host.
 */
export function packagedModules({ modulesDir, specs, requires }: PackageConfig): RegisteredModule[] {
  const { registered, unclear } = readSwiftModules(
    packagedSwift(modulesDir),
    specs.map((spec) => spec.name),
  );
  const open = unclear.filter(({ module }) => module === null || !requires.includes(module));
  if (!open.length) return registered;
  const lines = open.map(({ module, className, file, reason }) => {
    const host = module
      ? ` Or let the host app create it: name "${module}" in \`bakenative.package.requires\` of package.json, and call \`registerModule\` in \`configure\`.`
      : '';
    const fix = className ? `Make \`${className}()\` work.` : `Add one class that implements the contract.`;
    return `  ${file}: ${className ?? module}: ${reason}. ${fix}${host}`;
  });
  throw new Error(
    `bake package ios: the package cannot register these module classes, because it creates each one with \`<Class>()\`:\n${lines.join('\n')}`,
  );
}

/** The modules in `native/<name>` with code for `target` that is not in the package. */
export function modulesLeftToHost(root: string, target: string, modulesDir?: string | null): string[] {
  const swift = target === 'ios' ? packagedSwift(modulesDir) : [];
  return appModules(root)
    .filter((m) => m.kind === 'module' && m.platforms.includes(target as any) && !BUILT_IN.has(m.module))
    .filter((m) => !swift.some(({ text }) => new RegExp(`\\b${m.module}Spec\\b|\\bName\\("${m.module}"\\)`).test(text)))
    .map((m) => m.module);
}

export type PackageCommand = 'bake package spm' | 'bake package ios' | 'bake package android';

/** Adds a warning to `result` when the package leaves modules to the host. A build without it would hide that. */
export function warnModulesLeftToHost(
  command: PackageCommand,
  root: string,
  result: { warnings?: string[] },
  modulesDir?: string | null,
): void {
  const names = modulesLeftToHost(root, command.endsWith('android') ? 'android' : 'ios', modulesDir);
  if (!names.length) return;
  // A Swift package has no BakeNativePackage.json, so `bake release check` reads nothing from it.
  const check =
    command === 'bake package spm'
      ? ''
      : ` \`bake release check\` counts ${names.join(', ')} as present, so it relies on the host app.`;
  (result.warnings ??= []).push(
    `${command}: the package does not hold the native code of ${names.join(', ')}. The host app must compile it ` +
      `and call \`registerModule\` before it loads the bundle. An over-the-air update cannot bring it.${check}`,
  );
}
