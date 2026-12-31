// The Octane file of the module: the same boxes on every target. The React file has its own test in codex-relay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from 'octane/compiler';
import { createUniversalRoot } from 'octane/universal/native';
import { test } from 'vitest';

const MODULE = new URL('../../../registry/modules/arrangement-view/', import.meta.url);
const asModule = (code: string) => 'data:text/javascript,' + encodeURIComponent(code);

function compileNative(source: string, file: string, links: Record<string, string>): string {
  const { code } = compile(source, file, {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      module: 'bake:renderer',
      target: 'universal',
      text: 'host',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
  const all = { octane: 'octane/universal/native', 'bake:renderer': 'octane/universal/native', ...links };
  return asModule(
    code.replace(/from (["'])([^"']+)\1/g, (_, _quote, from: keyof typeof all) => {
      const to = all[from];
      return `from ${JSON.stringify(to.startsWith('data:') || to.startsWith('file:') ? to : import.meta.resolve(to))}`;
    }),
  );
}

interface Command {
  op: string;
  type: string;
  id: number;
  parent: number | null;
  props: { style: object | object[] };
}

/** Every box with its depth, and its place in the box around it if it is out of the flow. */
async function boxes(OS: string, app: string): Promise<string[]> {
  const links = {
    '@bake-native/core': asModule(`export const Platform = { OS: '${OS}' }; export const dir = () => 'ltr';`),
    './layout.portable': new URL('layout.portable.ts', MODULE).href,
    '@bake-native/octane': compileNative(
      `export function View(props) @{ <bake-container style={props.style}>{props.children}</bake-container> }
export const defineCustomView = () => View;`,
      'views.tsrx',
      {},
    ),
  };
  const view = compileNative(readFileSync(new URL('index.tsrx', MODULE), 'utf8'), 'index.tsrx', links);
  const { App } = await import(
    compileNative(
      `import { ArrangementView, Primary, Secondary, SystemLayoutObserver } from './view';\nexport function App() @{ ${app} }`,
      'App.tsrx',
      { './view': view },
    )
  );
  const commands: Command[] = [];
  const driver = {
    id: 'native',
    capabilities: { text: 'host', visibility: true },
    events: { classify: () => null },
    prepareBatch: (_container: object, batch: { commands: Command[] }) => ({
      apply: () => commands.push(...batch.commands),
      abort() {},
    }),
    getPublicInstance: (_container: object, id: number) => ({ id }),
  };
  const root = createUniversalRoot({}, driver as never, { scheduleMicrotask: (run) => queueMicrotask(run) });
  root.render(App, {});
  await new Promise((done) => setTimeout(done, 0));
  const made = new Map(commands.filter((c) => c.op === 'create' && c.type !== '#text').map((c) => [c.id, c]));
  const list = (parent: number | null, depth: number): string[] =>
    commands
      .filter((c) => c.op === 'insert' && c.parent === parent && made.has(c.id))
      .flatMap(({ id }) => {
        const { position, left, top, width, height } = Object.assign({}, ...[made.get(id)!.props.style].flat());
        const place = position === 'absolute' ? `at ${left} ${top}, ${width} x ${height}` : 'in flow';
        return [`${depth} ${place}`, ...list(id, depth + 1)];
      });
  return list(null, 0);
}

const TARGETS = ['ios', 'android', 'web', 'macos', 'windows'];

test('Octane: the panes are in the same boxes on every target, also with padding on the container', async () => {
  for (const style of ['', ' style={{ padding: 20 }}'])
    for (const OS of TARGETS)
      assert.deepEqual(
        await boxes(
          OS,
          `<ArrangementView${style}><Primary>{'one'}</Primary><Secondary>{'two'}</Secondary></ArrangementView>`,
        ),
        ['0 in flow', '1 at 0 0, 100% x 100%', '2 at 0 0, 100% x 100%', '2 at 0 0, 0 x 0'],
        OS + style,
      );
});

test('Octane: SystemLayoutObserver leaves its content in the flow', async () => {
  for (const OS of TARGETS)
    assert.deepEqual(
      await boxes(OS, `<SystemLayoutObserver>{'content'}</SystemLayoutObserver>`),
      OS === 'ios' || OS === 'android' ? ['0 in flow', '1 in flow'] : ['0 in flow'],
      OS,
    );
});
