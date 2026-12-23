// An app with three native views of its own, for the tests of builds, packages and links.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished } from 'vitest';
import { readViewSpec } from '../../packages/codegen/dist/index.js';
import { createView } from '../../packages/cli/cli/views.ts';
import { defaultHermesc, nativeTool } from '../../packages/cli/dist/internal.js';

const repo = resolve(import.meta.dirname, '../..');
export const bake = (...args: string[]) =>
  spawnSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], { encoding: 'utf8' });

/** Why this machine cannot build an app, or null. */
export function missingTool(): string | null {
  const hermesc = defaultHermesc();
  if (!hermesc || !existsSync(hermesc)) return 'hermesc is not built (pnpm hermes, or BAKE_HERMESC)';
  try {
    nativeTool('bake-css-lint');
    return null;
  } catch (error) {
    return String(error);
  }
}

const screen = (guarded: string) => `<View>
    <Swatch text="shown" />
    ${guarded}
  </View>`;
const REACT_SCREEN = screen(`{import.meta.env.BAKE_TARGET === 'ios' ? <Dial text="iOS only" /> : null}
    {Platform.OS === 'ios' ? <Dial text="iOS only" /> : null}`);
const OCTANE_SCREEN = screen(`@if (import.meta.env.BAKE_TARGET === 'ios') { <Dial text="iOS only" /> }
    @if (Platform.OS === 'ios') { <Dial text="iOS only" /> }`);

/** An app whose three views are written for iOS only: one shown, one behind both kinds of iOS check, one never shown. */
export async function app(renderer: 'react' | 'octane') {
  const root = mkdtempSync(join(tmpdir(), 'bake-view-build-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const config = (...targets: string[]) =>
    writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify({ renderer, targets })};\n`);
  config('ios');
  mkdirSync(join(root, 'src'));
  const file = renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx';
  const text = `import { Platform, View } from '@bake-native/${renderer}';
import { Swatch } from '../native/swatch';
import { Dial } from '../native/dial';
import { Unused } from '../native/unused';
export const Later = () => ${renderer === 'react' ? '<Unused text="never" />' : '@{ <Unused text="never" /> }'};
export function App() ${renderer === 'react' ? `{ return ${REACT_SCREEN}; }` : `@{ ${OCTANE_SCREEN} }`}
`;
  writeFileSync(join(root, file), text);
  for (const name of ['Swatch', 'Dial', 'Unused']) await createView({ command: 'view new', name, root });
  // The other targets came after the views, so the views have only their Swift files.
  config('ios', 'android', 'windows', 'web');
  const signature = (name: string) => {
    const spec = join(root, 'native', name.toLowerCase(), `${name}.native.ts`);
    return readViewSpec(readFileSync(spec, 'utf8'), spec).signature;
  };
  const line = text.split('\n').findIndex((l) => l.includes('<Swatch')) + 1;
  return { root, file, line, signature };
}
