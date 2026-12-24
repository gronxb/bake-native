// An app with a real `List` of text fields for each renderer, built for the web by the CLI of `repo`.
// web.test.ts and time.ts drive it. `setList` (on the page) picks the list:
//   page     scrolls with the page
//   own      has its own height
//   recycle  as `page`, with `recycleItems`
//   modal    as `own`, inside an open `Modal` with the two fields around it
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { serve } from '../../parity/lib/serve.ts';

export const renderers = ['react', 'octane'] as const;
export type Renderer = (typeof renderers)[number];
export const repo = resolve(import.meta.dirname, '../../..');

const source = (renderer: Renderer) => {
  const state = `
  const [list, setList] = useState({ kind: '', itemHeight: 64 });
  useEffect(() => { globalThis.setList = setList; }, []);
  const modal = list.kind === 'modal';
  const own = list.kind === 'own' || modal;`;
  const page = `<TextInput accessibilityLabel="before" />
        <List
          key={list.kind + list.itemHeight}
          data={rows}
          itemHeight={list.itemHeight}
          keyExtractor={(row) => 'row-' + row}
          recycleItems={list.kind === 'recycle'}
          style={own ? { height: modal ? 700 : 844 } : undefined}
          renderItem={({ item }) => <TextInput accessibilityLabel={'Row ' + item} style={{ height: 30 }} />}
        />
        <TextInput accessibilityLabel="after" />`;
  const body = `
    <View>
      {modal ? (
        <Modal visible>
          <View>
        ${page}
          </View>
        </Modal>
      ) : null}
      {list.kind && !modal ? (
        <View>
        ${page}
        </View>
      ) : null}
    </View>`;
  return `import { List, Modal, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
const rows = Array.from({ length: 1000 }, (_, i) => i);
export function App() ${renderer === 'react' ? `{${state}\n  return (${body}\n  );\n}` : `@{${state}\n${body}\n}`}
`;
};

/** Builds the app of both renderers and serves them: `url + renderer + '/dist/web/'`. */
export async function buildApps(from = repo) {
  const out = join(from, 'tests/e2e/.out');
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(join(out, 'list-order-'));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    await Promise.all(
      renderers.map(async (renderer) => {
        const root = join(dir, renderer);
        mkdirSync(join(root, 'src'), { recursive: true });
        writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), source(renderer));
        const dependencies = { [`@bake-native/${renderer}`]: 'workspace:*' };
        writeFileSync(
          join(root, 'package.json'),
          JSON.stringify({ name: `list-order-${renderer}`, private: true, type: 'module', dependencies }),
        );
        const bake = join(from, 'packages/cli/dist/bake.js');
        await promisify(execFile)(process.execPath, [bake, 'build', '--root', root, '--target', 'web'], { cwd: from });
      }),
    );
    const servers = await Promise.all(renderers.map((renderer) => serve(join(dir, renderer, 'dist/web'))));
    return {
      url: Object.fromEntries(renderers.map((renderer, i) => [renderer, servers[i]!.url])) as Record<Renderer, string>,
      async close() {
        await Promise.all(servers.map((server) => server.close()));
        remove();
      },
    };
  } catch (error) {
    remove();
    throw error;
  }
}
