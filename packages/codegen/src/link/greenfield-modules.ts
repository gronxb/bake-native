import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPLE_RUNTIME_DIR } from './types.ts';
import { mergeNativeDeps } from '../deps/merge.ts';
import { specFiles } from '../specs/emit.ts';
import type { ModuleSpec } from '../specs/types.ts';
import type { AppModuleSource } from './types.ts';
import { appCustomViewUnits, appUnits } from './units.ts';

/** Opt in through the template's actual registry reference. Embedded projects can share its layout. */
export function greenfieldHost(root: string, target: string) {
  const desktop = target === 'mac' || target === 'windows';
  const project = desktop
    ? join(root, target === 'mac' ? 'macos' : 'windows', 'src/main.rs')
    : join(root, target === 'ios' ? 'ios/project.yml' : 'android/app/build.gradle.kts');
  if (!existsSync(project)) return null;
  const source = readFileSync(project, 'utf8');
  const registration = `.bake/native/${target}/${desktop ? 'gpui/registry.rs' : 'greenfield'}`;
  if (!source.includes(registration)) return null;
  if (desktop) return 'desktop';
  return target === 'ios' && source.includes(APPLE_RUNTIME_DIR) ? 'prebuilt-ios' : 'mobile';
}

/** Only the scaffolded mobile hosts compile this directory. Each root gets its own instances. */
export function greenfieldModuleFiles(
  target: string,
  app: readonly AppModuleSource[],
  specs: Map<string, ModuleSpec>,
  customViews: readonly AppModuleSource[] = [],
) {
  const ios = target === 'ios';
  const units = appUnits(target, app);
  const files = units.flatMap((unit) => {
    const contract = specFiles(specs.get(unit.module)!, { langs: [ios ? 'swift' : 'kotlin'] });
    return [...unit.files, ...contract].map((f) => ({ path: `app/${unit.name}/${f.path}`, text: f.text }));
  });
  const instances = units
    .map((m) => (ios ? `${m.module}Module()` : `${m.class}(${m.context ? 'context' : ''})`))
    .join(', ');
  const views = appCustomViewUnits(target, customViews);
  for (const view of views)
    for (const f of view.files) files.push({ path: `app/${view.name}/${f.path}`, text: f.text });
  const factories = views
    .map((v) =>
      ios
        ? `  BakeNativeCustomViewRegistry.shared.register(name: ${JSON.stringify(v.module)}) { ${v.class}() }`
        : `    com.bakenative.BakeNativeCustomViewRegistry.register(${JSON.stringify(v.module)}) { ctx -> ${v.class}(ctx) }`,
    )
    .join('\n');
  if (ios) {
    const deps = mergeNativeDeps(
      [...units, ...views].map((m) => m.deps),
      'apple',
    );
    files.push(
      {
        path: 'deps.json',
        text: `${JSON.stringify(
          {
            packages: deps.packages.map((p) => ({
              identity: p.identity,
              url: p.url,
              ...(p.exact ? { exact: p.exact } : p.from ? { from: p.from } : {}),
              products: p.products,
            })),
            binaryTargets: deps.binaryTargets
              .filter((b) => Boolean(b.path))
              .map((b) => ({ name: b.name, path: b.path })),
            frameworks: deps.frameworks,
          },
          null,
          2,
        )}\n`,
      },
      {
        path: 'Registry.swift',
        text: `import BakeNativeKit

@MainActor func bakeRegistryModules() -> [any BakeNativeModule] { [${instances}] }

@MainActor func registerBakeViews() {
${factories}
}
`,
      },
    );
  } else {
    const deps = mergeNativeDeps(
      [...units, ...views].map((m) => m.deps),
      'android',
    );
    const jniLibs = deps.jniLibs
      .map((j) => j.path)
      .filter((p): p is string => Boolean(p))
      .join('\n');
    const extraSources = deps.sources.filter(Boolean).join('\n');
    files.push(
      { path: 'maven.txt', text: deps.maven.map((m) => m.coordinate).join('\n') },
      { path: 'jni-libs.txt', text: jniLibs },
      ...(extraSources ? [{ path: 'sources.txt', text: extraSources }] : []),
      {
        path: 'Registry.kt',
        text: `package com.bakenative.generated

import android.content.Context
import com.bakenative.modules.BakeNativeModule

fun bakeRegistryModules(context: Context): List<BakeNativeModule> = listOf(${instances})

fun registerBakeViews() {
${factories}
}
`,
      },
    );
  }
  return files;
}
