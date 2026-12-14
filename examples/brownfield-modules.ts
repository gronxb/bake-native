// Both renderer tabs run the same verifier. Compile the registry implementations and generated
// specs into the example apps and instantiate them only on a registry-modules screen.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appModuleSources, appModuleSpecs, appModules, appUnits, specFiles } from '../packages/codegen/src/index.ts';

const target = process.argv[2];
if (target !== 'ios' && target !== 'android') throw new Error('Expected ios or android');
const ios = target === 'ios';
const root = resolve(import.meta.dirname, '../tests/registry-modules');
const out = join(import.meta.dirname, target + '-brownfield/build/registry');
const specs = appModuleSpecs(root);
const units = appUnits(target, appModuleSources(appModules(root).filter(m => m.kind === 'module'), root, target));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const unit of units) {
  const files = specFiles(specs.get(unit.module)!, { langs: [ios ? 'swift' : 'kotlin'] });
  for (const file of [...unit.files, ...files]) writeFileSync(join(out, file.path), file.text);
}
const constructors = units.map((m) =>
  ios ? m.module + 'Module()' : m.class + '(' + (m.context ? 'context' : '') + ')',
);
writeFileSync(
  join(out, ios ? 'Registry.swift' : 'Registry.kt'),
  ios
    ? 'import BakeNativeKit\n@MainActor func registryModules() -> [any BakeNativeModule] { [' + constructors.join(', ') + '] }\n'
    : 'package com.bakenative.modules\nfun registryModules(context: android.content.Context) = listOf(' +
        constructors.join(', ') +
        ')\n',
);
