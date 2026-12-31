// Which native modules and views of an app are in its feature package, and which ones the host app brings.
import { readFileSync } from 'node:fs';
import { appModules, readLock } from '@bake-native/codegen';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import { unavailableModules } from './build-checks.ts';
import { BUILT_IN_VIEWS } from './build-modules.ts';
import { packageConfig, type PackageConfig } from './package.ts';
import { packagedSwiftFiles } from './packaged-swift.ts';
import { readSwiftModules, type RegisteredModule } from './swift-modules.ts';

/** Every iOS and Android host has these modules and views built in. */
const BUILT_IN = new Set<string>([...FIRST_PARTY_MODULES, 'Haptics', ...BUILT_IN_VIEWS]);

/**
 * The module classes in the `modules` folders, which the generated entry point creates and registers. A class that it
 * cannot create stops the build, unless package.json leaves the module to the host.
 */
export function packagedModules({ modulesDirs, specs, requires }: PackageConfig): RegisteredModule[] {
  const { registered, unclear } = readSwiftModules(
    packagedSwiftFiles(modulesDirs).map(({ path, file }) => ({ file, text: readFileSync(path, 'utf8') })),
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

export type PackageCommand = 'bake package spm' | 'bake package ios' | 'bake package android';

export interface PackageNatives {
  /** The classes that the package creates and registers itself. */
  registered: RegisteredModule[];
  /** `requires` of this package: what its host app must register. */
  requires: string[];
}

/** The modules and registry views of the app that a host for `target` does not have built in. */
function appNatives(root: string, target: 'ios' | 'android', pkg: PackageConfig) {
  const installed = appModules(root);
  const absent = unavailableModules(installed, target, readLock(root).modules);
  // A spec without any code counts: the app was written for a host that has the module.
  const own = installed.filter((m) => !absent.has(m.module) && !BUILT_IN.has(m.module));
  const names = (kind: 'module' | 'view') => own.filter((m) => m.kind === kind).map((m) => m.module);
  const written = (pkg.schema.modules ?? [])
    .map((m: { name: string }) => m.name)
    .filter((name: string) => !BUILT_IN.has(name) && !absent.has(name));
  return {
    modules: [...new Set([...names('module'), ...written])].sort(),
    views: names('view').sort(),
    /** Where the iOS code of a module is, by module. */
    folders: new Map(own.filter((m) => m.platforms.includes('ios')).map((m) => [m.module, `native/${m.name}`])),
  };
}

/**
 * Who brings each native module and registry view of the app: the package or its host. A part that nobody brings
 * stops the build, called or not, because an over-the-air update cannot bring it either.
 */
export function packageNatives(command: PackageCommand, root: string, pkg: PackageConfig): PackageNatives {
  const target = command === 'bake package android' ? 'android' : 'ios';
  // Only `bake package ios` compiles the `modules` folders in.
  const registered = command === 'bake package ios' ? packagedModules(pkg) : [];
  const inPackage = new Set(registered.map(({ module }) => module));
  // One list serves all three commands, so it can name a module that only this package compiles in.
  const requires = pkg.requires.filter((name) => !inPackage.has(name));
  const natives = appNatives(root, target, pkg);
  const modules = natives.modules.filter((name) => !inPackage.has(name) && !requires.includes(name));
  const views = natives.views.filter((name) => !requires.includes(name));
  const names = [...modules, ...views];
  if (!names.length) return { registered, requires };
  // The id comes from the app until package.json has this block, so the example keeps it.
  const id = packageConfig(root) ? '' : `"id": "${pkg.id}", `;
  const list = [...new Set([...pkg.requires, ...names])].map((name) => `"${name}"`).join(', ');
  const register = [
    ...(modules.length ? [`${modules.join(', ')} with \`registerModule\` in \`configure\``] : []),
    ...(views.length ? [`${views.join(', ')} with \`BakeNativeCustomViewRegistry\``] : []),
  ];
  const inApp = modules.filter((name) => command === 'bake package ios' && natives.folders.has(name));
  const folders = inApp.map((name) => `"${natives.folders.get(name)}"`).join(', ');
  throw new Error(
    [
      `${command}: the package does not hold the native code of ${names.join(', ')}, and an over-the-air update cannot bring it.`,
      `If the host app has it, say so in package.json: "bakenative": { "package": { ${id}"requires": [${list}] } }`,
      `The host app then registers ${register.join(' and ')}, before the bundle loads.`,
      ...(inApp.length
        ? [`Or compile ${inApp.join(', ')} into the package, in the same block: "modules": [${folders}]`]
        : []),
      'Or remove from the folder `native` what the app does not need.',
    ].join('\n  '),
  );
}
