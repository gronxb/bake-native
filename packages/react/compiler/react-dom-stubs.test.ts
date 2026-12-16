import { describe, expect, it } from 'vitest';
import { createReactDomStubs, extractNamedImports } from './react-dom-stubs.ts';

describe('react-dom post-treeshake stubs', () => {
  it('extracts runtime named imports and skips type-only specifiers', () => {
    const src = `
      import type { Root } from 'react-dom/client';
      import { createRoot, type HydrateOptions, hydrateRoot as hr } from 'react-dom/client';
    `;
    expect(extractNamedImports(src, 'react-dom/client')).toEqual(['createRoot', 'hydrateRoot']);
  });

  it('isolates stubs per (importer, specifier) and reports only markers surviving in chunks', () => {
    const files: Record<string, string> = {
      '/app/src/Dead.tsx': `import { createRoot } from 'react-dom/client';`,
      '/app/src/Live.tsx': `import { createRoot } from 'react-dom/client';`,
      '/app/node_modules/bad-ui/index.js': `import { createPortal, findDOMNode } from 'react-dom';`,
    };
    const stubs = createReactDomStubs({
      root: '/app',
      adapter: '/adapter',
      isInternal: (p) => p.includes('/node_modules/react/'),
      readSource: (p) => files[p] ?? '',
    });

    const deadVid = stubs.resolveSubpath('react-dom/client', '/app/src/Dead.tsx');
    const liveVid = stubs.resolveSubpath('react-dom/client', '/app/src/Live.tsx');
    const vendorVid = stubs.resolveRootNamed('/app/node_modules/bad-ui/index.js');

    expect(deadVid).toBeDefined();
    expect(liveVid).toBeDefined();
    expect(deadVid).not.toBe(liveVid);
    expect(vendorVid).toBeDefined();

    const deadLoaded = stubs.load(deadVid!)!;
    const liveLoaded = stubs.load(liveVid!)!;
    const vendorLoaded = stubs.load(vendorVid!)!;
    expect(deadLoaded.moduleSideEffects).toBe(false);
    expect(liveLoaded.code).toContain('export const createRoot = __s;');
    expect(vendorLoaded.code).toContain('export * from "/adapter/dom.js";');
    expect(vendorLoaded.code).toContain('export const findDOMNode = globalThis.__bakeReactDomStub_');

    // Simulate tree-shaking: only liveLoaded and vendorLoaded markers survive in the final chunk
    const liveMarker = /__bakeReactDomStub_\d+/.exec(liveLoaded.code)![0];
    const vendorMarker = /__bakeReactDomStub_\d+_findDOMNode/.exec(vendorLoaded.code)![0];
    const surviving = stubs.survivingFindings([{ code: `use(globalThis.${liveMarker}, globalThis.${vendorMarker});` }]);

    expect(surviving.map((f) => ({ file: f.file, subject: f.subject }))).toEqual([
      { file: 'src/Live.tsx', subject: 'react-dom/client' },
      { file: 'node_modules/bad-ui/index.js', subject: 'react-dom:findDOMNode' },
    ]);
  });
});
