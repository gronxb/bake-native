import { describe, expect, it } from 'vitest';
import { collectImportedNames, moduleGraphPlugin } from '../src/fail-closed-plugins.ts';

describe('fail-closed bundler plugins', () => {
  it('collects runtime named imports while ignoring type imports', () => {
    const src = `
      import type { Stats } from 'node:fs';
      import fs, { readFileSync, type PathLike, writeFileSync as wf } from 'node:fs';
    `;
    expect(collectImportedNames(src, 'node:fs')).toEqual(['readFileSync', 'writeFileSync']);
  });

  it('collects names that a file passes on, also in minified code and beside other braces', () => {
    const names = (source: string) => collectImportedNames(source, 'node:crypto');
    expect(names(`export { randomFillSync as default, webcrypto } from 'node:crypto';`)).toEqual([
      'randomFillSync',
      'webcrypto',
    ]);
    expect(names(`import{createHash as a}from"node:crypto";export{randomUUID}from"node:crypto";`)).toEqual([
      'createHash',
      'randomUUID',
    ]);
    expect(names(`export function f() {}\nimport { createHmac } from 'node:crypto'`)).toEqual(['createHmac']);
    expect(names(`export type { Hash } from 'node:crypto';\nexport { local };\nimport 'node:crypto';`)).toEqual([]);
  });

  it('captures raw reverse importer graph lazily in moduleGraphPlugin', () => {
    const mg = moduleGraphPlugin('/workspace/app');
    const infoById: Record<string, { importers: string[]; dynamicImporters: string[] }> = {
      '/workspace/app/node_modules/leaf/index.js': {
        importers: ['/workspace/app/src/App.tsx'],
        dynamicImporters: [],
      },
      '\0virtual-ignore': {
        importers: ['/workspace/app/src/App.tsx'],
        dynamicImporters: [],
      },
    };
    mg.plugin.generateBundle.call({
      getModuleIds: () => Object.keys(infoById),
      getModuleInfo: (id: string) => infoById[id],
    });

    const graph = mg.getImportersOf();
    expect(graph.get('node_modules/leaf/index.js')).toEqual(['src/App.tsx']);
    expect(graph.has('\0virtual-ignore')).toBe(false);
    // Repeated call returns memoized instance
    expect(mg.getImportersOf()).toBe(graph);
  });
});
