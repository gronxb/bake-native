import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { migrateCommand } from '../cli/migrate-primitives.ts';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    lstatSync: () => ({ isDirectory: () => true }),
    readdirSync: () =>
      ['App.tsx', 'Readme.md', 'node_modules', 'dist', 'linked.tsx'].map((name) => ({
        name,
        isFile: () => name.includes('.'),
        isDirectory: () => !name.includes('.'),
        isSymbolicLink: () => name === 'linked.tsx',
      })),
    readFileSync: (path: string, ...args: any[]) =>
      String(path).endsWith('App.tsx')
        ? 'const app = <div>\n  <dialog/>\n</div>'
        : (fs.readFileSync as any)(path, ...args),
    writeFileSync: write,
  };
});

test('only --write saves conversions and dry runs report manual items with paths and counts', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    migrateCommand('app', false);
    expect(write).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledWith(expect.stringMatching(/^App.tsx:2 .*Modal/));
    expect(output).toHaveBeenCalledWith('Dry run | 1 file | 1 converted | 1 flagged');
    migrateCommand('app', true);
    expect(write).toHaveBeenCalledExactlyOnceWith(
      join('app', 'App.tsx'),
      "import { View } from '@bake-native/react';\nconst app = <View>\n  <dialog/>\n</View>",
    );
  } finally {
    output.mockRestore();
  }
});
