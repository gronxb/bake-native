import { basename, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { migrateCommand } from '../cli/migrate-primitives.ts';

const { files, write } = vi.hoisted(() => {
  const files = new Map<string, string>();
  return { files, write: vi.fn((path: string, code: string) => files.set(path, code)) };
});
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    lstatSync: () => ({ isDirectory: () => true }),
    readdirSync: () =>
      [...Array.from(files.keys(), (file) => basename(file)), 'Readme.md', 'node_modules', 'dist', 'linked.tsx'].map(
        (name) => ({
          name,
          isFile: () => name.includes('.'),
          isDirectory: () => !name.includes('.'),
          isSymbolicLink: () => name === 'linked.tsx',
        }),
      ),
    readFileSync: (path: string, ...args: any[]) => files.get(path) ?? (fs.readFileSync as any)(path, ...args),
    writeFileSync: write,
  };
});

afterEach(() => {
  files.clear();
  write.mockClear();
  vi.restoreAllMocks();
});

test('only --write saves conversions and dry runs report manual items with paths and counts', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  files.set(join('app', 'App.tsx'), 'const app = <div>\n  <dialog/>\n</div>');
  migrateCommand('app', false);
  expect(write).not.toHaveBeenCalled();
  expect(output).toHaveBeenCalledWith(expect.stringMatching(/^App.tsx:2 .*Modal/));
  expect(output).toHaveBeenCalledWith('Dry run | 1 file | 1 converted | 1 flagged');
  migrateCommand('app', true);
  expect(write).toHaveBeenCalledExactlyOnceWith(join('app', 'App.tsx'), 'const app = <view>\n  <dialog/>\n</view>');
});

test('a second --write makes zero file changes for React and Octane', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  files.set(
    join('app', 'App.tsx'),
    'import { View } from \'@bake-native/react\';\nconst app = <View><input type="text"/></View>',
  );
  files.set(
    join('app', 'App.tsrx'),
    "import { View } from '@bake-native/octane';\nexport function App() @{ <View><p>Hi</p></View> }",
  );
  migrateCommand('app', true);
  expect(write).toHaveBeenCalledTimes(2);
  expect(output).toHaveBeenCalledWith('Write mode | 2 files | 4 converted | 0 flagged');
  write.mockClear();
  migrateCommand('app', true);
  expect(write).not.toHaveBeenCalled();
  expect(output).toHaveBeenCalledWith('Write mode | 2 files | 0 converted | 0 flagged');
});

test('keeps the external card and button styles in a single-screen Octane app', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const sheet = join('app', 'styles.css');
  files.set(
    join('app', 'App.tsrx'),
    'function App() @{ <section><div class="title">Title</div><button class="btn">Tap</button></section> }',
  );
  files.set(
    sheet,
    '.title { font-size: 18px; } .btn { padding: 8px; background: white; border: 0; border-radius: 10px; }',
  );
  migrateCommand('app', false);
  expect(write).not.toHaveBeenCalled();
  migrateCommand('app', true);
  expect(files.get(sheet)).toContain('.title { display: block; font-size: 18px; }');
  expect(files.get(sheet)).toContain(
    '.btn { display: inline-block; font-size: 0.875em; line-height: normal; text-align: center; padding: 8px;',
  );
  write.mockClear();
  migrateCommand('app', true);
  expect(write).not.toHaveBeenCalled();
});

test('resolves imported Tailwind Preflight CSS and preserves flex-row without editing the stylesheet', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const css = join('app', 'index.css');
  const appFile = join('app', 'App.tsx');
  files.set(css, '@import "tailwindcss";\n');
  files.set(
    appFile,
    'import \'./index.css\';\nexport const App = () => <div className="flex items-center"><h1>Title</h1></div>;',
  );
  migrateCommand('app', true);
  expect(files.get(css)).toBe('@import "tailwindcss";\n');
  expect(files.get(appFile)).toBe(
    'import \'./index.css\';\nexport const App = () => <view className="flex flex-row items-center"><text accessibilityRole="heading" aria-level={1}>Title</text></view>;',
  );
});
