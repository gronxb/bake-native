import { describe, expect, it } from 'vitest';
import {
  formatTypecheckDiagnostic,
  parseTypecheckDiagnostics,
  resolveTypecheckerBin,
  runAppTypecheck,
} from '../src/typecheck-pass.ts';

describe('bake check --typecheck pass', () => {
  it('parses paren and colon tsc/tsrs diagnostics and ignores node_modules errors', () => {
    const output = [
      'src/App.tsx(14,7): error TS2339: Property "mark" does not exist on type "Performance".',
      'src/util.ts:3:12 - error TS2322: Type "string" is not assignable to type "number".',
      'node_modules/some-pkg/index.d.ts(9,1): error TS2304: Cannot find name "DOMWindow".',
      '../outside/shared.ts(2,1): error TS2304: Cannot find name "Foo".',
    ].join('\n');

    const { appErrors, ignoredVendorCount } = parseTypecheckDiagnostics(output, '/workspace/app');
    expect(ignoredVendorCount).toBe(2);
    expect(appErrors).toEqual([
      {
        file: 'src/App.tsx',
        line: 14,
        column: 7,
        code: 'TS2339',
        id: 'typecheck-ts2339',
        message: 'Property "mark" does not exist on type "Performance".',
      },
      {
        file: 'src/util.ts',
        line: 3,
        column: 12,
        code: 'TS2322',
        id: 'typecheck-ts2322',
        message: 'Type "string" is not assignable to type "number".',
      },
    ]);
    expect(formatTypecheckDiagnostic(appErrors[0])).toBe(
      'src/App.tsx:14:7  Property "mark" does not exist on type "Performance". (TS2339)',
    );
  });

  it('prefers tsrs over tsc when walking up node_modules/.bin', () => {
    const found = resolveTypecheckerBin('/a/b/app', {
      platform: 'linux',
      exists: (p) => p.replaceAll('\\', '/').endsWith('/a/node_modules/.bin/tsrs'),
    });
    expect(found?.tool).toBe('tsrs');

    const fallback = resolveTypecheckerBin('/a/b/app', {
      platform: 'win32',
      exists: (p) => p.replaceAll('\\', '/').endsWith('/a/b/app/node_modules/.bin/tsc.cmd'),
    });
    expect(fallback?.tool).toBe('tsc');
  });

  it('skips cleanly when tsconfig.json is absent', () => {
    const res = runAppTypecheck('/app', { exists: () => false });
    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('no tsconfig.json');
  });

  it('passes when only node_modules errors occurred despite non-zero exit', () => {
    const res = runAppTypecheck('/app', {
      exists: () => true,
      resolveBin: () => ({ bin: '/app/node_modules/.bin/tsrs', tool: 'tsrs' }),
      exec: () => ({
        status: 2,
        stdout: 'node_modules/foo/index.d.ts(1,1): error TS2304: Cannot find name "Window".\n',
        stderr: '',
      }),
    });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('fails when app source has TS errors', () => {
    const res = runAppTypecheck('/app', {
      exists: () => true,
      resolveBin: () => ({ bin: '/app/node_modules/.bin/tsrs', tool: 'tsrs' }),
      exec: () => ({
        status: 2,
        stdout: 'src/App.tsx(5,3): error TS2304: Cannot find name "localStorage".\n',
        stderr: '',
      }),
    });
    expect(res.ok).toBe(false);
    expect(res.errors).toHaveLength(1);
    expect(res.diagnostics[0]).toContain('src/App.tsx:5:3');
  });
});
