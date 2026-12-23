import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { customViewTypeId } from '@bake-native/core';
import { createMockHost } from '@bake-native/core/host';
import { test } from 'vitest';
import { defaultHermesc, nativeTool } from '../../packages/cli/dist/internal.js';

const repo = resolve(import.meta.dirname, '../..');

for (const renderer of ['react', 'octane']) {
  test(`${renderer} binds named props and native events to a locally defined view without a spec`, async (t) => {
    const hermesc = defaultHermesc();
    if (!hermesc || !existsSync(hermesc)) return t.skip('hermesc is not built (pnpm hermes, or BAKE_HERMESC)');
    try {
      nativeTool('bake-css-lint');
    } catch (error) {
      return t.skip(String(error));
    }
    const root = mkdtempSync(join(tmpdir(), 'bake-custom-view-'));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    const view = `<GreetingView text="Hello" privateValue="keep-local" style={{ width: 180, height: 44 }}
      onSelect={detail => console.log(detail.text)} />`;
    writeFileSync(
      join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'),
      `import { defineCustomView as define, type ViewProps } from '@bake-native/${renderer}';
type GreetingProps = ViewProps & { text: string; privateValue: string; onSelect: (detail: { text: string }) => void };
const GreetingView = define<GreetingProps>({ name: 'GreetingView', props: ['text'], events: ['select'] });
${renderer === 'react' ? `export function App() { return ${view}; }` : `export function App() @{ ${view} }`}`,
    );
    execFileSync(process.execPath, [
      join(repo, 'packages/cli/dist/bake.js'),
      'build',
      '--root',
      root,
      '--target',
      'ios',
    ]);
    // The build puts the app in a chunk of its own, which the host loads.
    const host = createMockHost({
      evalChunk: (id: string) =>
        runInContext(readFileSync(join(root, 'dist/ios', id.replace(/\.hbc$/, '.js')), 'utf8'), context, {
          filename: id,
        }),
    });
    const selected: string[] = [];
    const context = createContext({
      __bn: host,
      console: { ...console, log: (text: string) => selected.push(text) },
      queueMicrotask,
      setTimeout,
      clearTimeout,
      performance,
    });
    runInContext(readFileSync(join(root, 'dist/ios/app.js'), 'utf8'), context);
    await new Promise((resolve) => setImmediate(resolve));
    const node = host.root().children[0];
    assert.equal(node.customTypeId, customViewTypeId('GreetingView'));
    assert.deepEqual(JSON.parse(node.customPayload), { text: 'Hello' });
    context.__bnDispatch(host.key(node), 'select', 0, '{"text":"greeted"}');
    assert.deepEqual(selected, ['greeted']);
  });
}
