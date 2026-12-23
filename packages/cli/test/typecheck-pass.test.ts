import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { printReport } from '../src/build-report.ts';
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

// Neither `tsc` nor `tsrs` reads `.tsrx`, so a pass must not speak for those files (#621).
describe('--typecheck in an app with .tsrx components', () => {
  const app = (files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'bake-typecheck-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    for (const [path, text] of Object.entries({ 'tsconfig.json': '{}', ...files })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  };
  const check = (root: string, stdout = '') =>
    runAppTypecheck(root, {
      resolveBin: () => ({ bin: 'tsc', tool: 'tsc' }),
      exec: () => ({ status: stdout ? 2 : 0, stdout, stderr: '' }),
    });
  const printed = (typecheck: ReturnType<typeof check>) => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((text) => void lines.push(text));
    onTestFinished(() => log.mockRestore());
    const ui = { rich: false, end() {}, line: (_: string, __: string, plain: string) => lines.push(plain) };
    printReport({ ok: true, targets: {}, diagnostics: [], typecheck } as any, ui as any, false, 'bake check');
    return lines.join('\n');
  };

  it('names the files that were not checked and prints no pass', () => {
    const result = check(
      app({
        'src/App.tsrx': '',
        'src/ui/Card.tsrx': '',
        'src/util.ts': '',
        'node_modules/kit/Kit.tsrx': '',
        'dist/ios/Old.tsrx': '',
        '.bake/Copy.tsrx': '',
      }),
    );
    expect(result.unchecked).toEqual(['src/App.tsrx', 'src/ui/Card.tsrx']);
    const text = printed(result);
    expect(text).not.toContain('✓ typecheck');
    expect(text).toContain('2 .tsrx files were not type checked');
    expect(text).toContain('src/ui/Card.tsrx');
  });

  it('prints a pass when every source file was checked', () => {
    const result = check(app({ 'src/App.tsx': '' }));
    expect(result.unchecked).toEqual([]);
    expect(printed(result)).toContain('✓ typecheck');
  });

  it('does not report an import of an existing .tsrx file as missing', () => {
    const missing = (path: string) =>
      `src/main.ts(1,21): error TS2307: Cannot find module '${path}' or its corresponding type declarations.\n`;
    const root = app({ 'src/App.tsrx': '', 'src/main.ts': '' });
    expect(check(root, missing('./App.tsrx')).ok).toBe(true);
    expect(check(root, missing('./Gone.tsrx')).ok).toBe(false);
    expect(check(root, missing('./App.tsrx') + missing('./other')).errors).toHaveLength(1);
  });

  it('still fails on an error in a file that was checked', () => {
    const root = app({ 'src/App.tsrx': '', 'src/util.ts': '' });
    const result = check(root, "src/util.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n");
    expect(result.ok).toBe(false);
    expect(result.unchecked).toEqual(['src/App.tsrx']);
  });
});
