import { specSnake } from '../specs/emit.ts';
import type { ModuleSpec } from '../specs/types.ts';
import {
  CARGO_PATCHES,
  appSources,
  linkHeader,
  type AppModuleUnit,
  type ModuleUnit,
  type RegistrationView,
} from './types.ts';

const q = (v: unknown): string => JSON.stringify(v);

export function windowsFiles(
  target: string,
  units: ModuleUnit[],
  bakenative: string,
  views: RegistrationView[],
  mods: AppModuleUnit[],
  auto: AppModuleUnit[] = [],
  contracts: ModuleSpec[] = [],
  deps: any = null,
  where: ((abs: string) => string) | null = null,
): { path: string; text: string }[] {
  // The app modules' crates (<Name>.native.json windows.crates): exact versions, pinned with =.
  const crates = (deps?.all.windows.crates ?? [])
    .map((c: any) => {
      const parts = [c.version ? `version = ${q(`=${c.version}`)}` : `path = ${q(where!(c.path))}`];
      if (c.features.length) parts.push(`features = [${c.features.map(q).join(', ')}]`);
      if (c.defaultFeatures === false) parts.push('default-features = false');
      return `${c.name} = { ${parts.join(', ')} }\n`;
    })
    .join('');
  const toml = `${linkHeader('#', target, units)}# The host app depends on this crate; it links bake-runtime and any app-owned native modules.
[package]
name = "bakenative-app-modules"
version = "0.0.0"
edition = "2024"
publish = false

[lib]
path = "lib.rs"

[dependencies]
bake-runtime = { path = ${JSON.stringify(`${bakenative}/native/rust/crates/bake-runtime`)} }
${crates ? `\n[target.'cfg(windows)'.dependencies]\n${crates}` : ''}
# The BakeNative workspace's patches (native/rust/Cargo.toml), for \`cargo check\` of this crate on its
# own; a host whose crate depends on this one carries them itself (Cargo reads a root's patches).
[patch.crates-io]
${CARGO_PATCHES.map(([name, path]) => `${name} = { path = ${JSON.stringify(`${bakenative}/native/rust/${path}`)} }`).join('\n')}
`;
  // The app's own modules: each one's Rust file, copied to app/<name>/, is a module of this crate.
  const appMods = mods
    .map(
      (m) => `
#[cfg(windows)]
#[path = ${JSON.stringify(`app/${m.name}/${m.files[0]!.path}`)}]
mod ${m.rust};
`,
    )
    .join('');
  const rs = `${linkHeader('//', target, units)}
/// The first-party modules this crate turns on in bake-host-windows (sorted).
pub const MODULES: &[&str] = &[${units.map((u) => JSON.stringify(u.name)).join(', ')}];

/// The native views this crate turns on (manifest.json requires.views, sorted).
pub const VIEWS: &[&str] = &[${views.map((v) => JSON.stringify(v.name)).join(', ')}];

/// The app modules' contracts (generated from their specs) and \`bundle_modules::root(...)\`.
pub mod bundle_modules;
${contracts.map((c) => `pub mod ${specSnake(c.name)}_spec;\n`).join('')}
/// The app's own modules the bundles use (native/<name>, sorted by module name).
pub const APP_MODULES: &[&str] = &[${auto.map((m) => JSON.stringify(m.module)).join(', ')}];
${appMods}
/// Fresh instances of the app's own modules for one view: the host registers them next to the
/// built-ins (\`options.modules.register_arc(m)\` for each).
#[cfg(windows)]
pub fn modules() -> Vec<std::sync::Arc<dyn bake_runtime::modules::NativeModule>> {
    vec![${auto.map((m) => `${specSnake(m.module)}_spec::${specSnake(m.module)}_module(${m.rust}::${m.module}Module::default())`).join(', ')}]
}
`;
  return [
    { path: 'Cargo.toml', text: toml },
    { path: 'lib.rs', text: rs },
    // The app's own modules (native/<name>): their Rust sources, copied on every build.
    ...appSources(mods, 'app'),
  ];
}
