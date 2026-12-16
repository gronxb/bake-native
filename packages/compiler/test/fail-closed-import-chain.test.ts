import { describe, expect, it } from 'vitest';
import {
  annotateVendorFindings,
  findImportChain,
  formatImportChain,
  isVendorPath,
  packageNameFromPath,
} from '../src/fail-closed/import-chain.ts';

describe('fail-closed vendor import-chain attribution', () => {
  it('classifies vendor paths and extracts scoped and unscoped package names', () => {
    expect(isVendorPath('node_modules/foo/index.js')).toBe(true);
    expect(isVendorPath('packages/app/node_modules/@scope/pkg/dist/a.js')).toBe(true);
    expect(isVendorPath('src/App.tsx')).toBe(false);

    expect(packageNameFromPath('node_modules/lodash/get.js')).toBe('lodash');
    expect(packageNameFromPath('node_modules/@acme/sdk/dist/index.mjs')).toBe('@acme/sdk');
    expect(packageNameFromPath('node_modules/a/node_modules/@b/c/index.js')).toBe('@b/c');
    expect(packageNameFromPath('src/App.tsx')).toBeNull();
  });

  it('finds shortest app -> vendor import chain across single and multi-hop dependencies', () => {
    const importersOf = new Map<string, string[]>([
      ['node_modules/leaf-lib/index.js', ['node_modules/@acme/mid/index.js']],
      ['node_modules/@acme/mid/index.js', ['node_modules/@acme/mid/helper.js', 'src/features/Chart.tsx']],
      ['node_modules/@acme/mid/helper.js', ['src/features/Chart.tsx']],
      ['src/features/Chart.tsx', ['src/App.tsx']],
    ]);

    const chain = findImportChain('node_modules/leaf-lib/index.js', importersOf);
    expect(chain).toEqual([
      'src/features/Chart.tsx',
      'node_modules/@acme/mid/index.js',
      'node_modules/leaf-lib/index.js',
    ]);
    expect(formatImportChain(chain!)).toBe('src/features/Chart.tsx -> @acme/mid -> leaf-lib');
  });

  it('handles cycles, direct app imports, and unreachable modules cleanly', () => {
    const importersOf = new Map<string, string[]>([
      ['node_modules/a/index.js', ['node_modules/b/index.js']],
      ['node_modules/b/index.js', ['node_modules/a/index.js']],
      ['node_modules/direct/index.js', ['src/App.tsx']],
    ]);

    expect(findImportChain('node_modules/a/index.js', importersOf)).toBeNull();
    expect(findImportChain('node_modules/direct/index.js', importersOf)).toEqual([
      'src/App.tsx',
      'node_modules/direct/index.js',
    ]);
    expect(findImportChain('src/App.tsx', importersOf)).toBeNull();
  });

  it('annotates only vendor findings with importedVia and appends attribution once', () => {
    const importersOf = new Map<string, string[]>([
      ['node_modules/bad-sdk/index.js', ['src/screens/Home.tsx']],
    ]);
    const findings: { file: string; message: string; importedVia?: string[] }[] = [
      { file: 'src/App.tsx', message: 'window is not supported (global-window).' },
      { file: 'node_modules/bad-sdk/index.js', message: 'performance.mark is not supported (global-performance).' },
    ];

    const annotated = annotateVendorFindings(findings, importersOf);

    expect(annotated[0].importedVia).toBeUndefined();
    expect(annotated[0].message).toBe('window is not supported (global-window).');
    expect(annotated[1].importedVia).toEqual(['src/screens/Home.tsx', 'bad-sdk']);
    expect(annotated[1].message).toContain('[imported via src/screens/Home.tsx -> bad-sdk]');

    // Re-running is idempotent
    const twice = annotateVendorFindings(annotated, importersOf);
    expect(twice[1].message).toBe(annotated[1].message);
  });
});
