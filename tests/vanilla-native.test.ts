import { expect, test } from 'vitest';
import { bundleNative } from '../packages/cli/src/build-bundle.ts';
import { fontAssets } from '../packages/cli/src/build-css.ts';
import { splitNativeChunks } from '../packages/cli/src/native-chunks.ts';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { createMockHost } from '../packages/core/src/signal/mock-host.js';
import { prepare } from '../packages/cli/src/build-entries.ts';
import { selectRenderer, loadBuildTools } from '../packages/cli/src/build-tools.ts';

const root = join(import.meta.dirname, '../examples/vanilla');

test.each(['ios', 'android', 'mac', 'windows'])(
  '%s bundle drives a native tree without importing a renderer',
  async (target) => {
    const renderer = selectRenderer(root);
    expect(renderer).toBe('vanilla');
    const gen = prepare(root, [], [], renderer);
    const tools = await loadBuildTools(root, renderer);
    const { outputs, errors } = await bundleNative(
      { root, renderer, locales: [], unbaked: true },
      gen,
      target,
      tools,
      [],
      fontAssets(root),
    );
    expect(errors).toEqual([]);
    const chunks = outputs.filter((o) => o.type === 'chunk');
    expect(chunks.flatMap((chunk) => Object.keys(chunk.modules)).join('\n')).not.toMatch(
      /[/\\](react|octane|react-reconciler)[/\\]/,
    );
    const { js } = splitNativeChunks(chunks, { resumable: false, wake: 'frame', root });
    function launch() {
      const host = createMockHost({ platform: target });
      const env: any = { __bn: host, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask };
      runInNewContext(js, env);
      function nodes(node = host.root()): any[] {
        return [node, ...node.children.flatMap((child: any) => nodes(child))];
      }
      const texts = () =>
        nodes()
          .map((node) => node.text)
          .filter(Boolean);
      function dispatch(name: string, type = 'click', payload = '{}') {
        const node = nodes().find((el) => el.attrs.get('aria-label') === name);
        expect(node, name + ' in ' + texts().join(', ')).toBeDefined();
        env.__bnDispatch(node._key, type, 0, payload);
      }
      return {
        texts,
        stats: host._stats,
        dispatch,
        close() {
          const { commits } = host._stats;
          const tree = [...host.root().children];
          env.__bakeUnmount();
          expect(host._stats.commits).toBe(commits);
          expect(host.root().children).toEqual(tree);
        },
      };
    }
    const { dispatch, texts, close, stats } = launch();
    expect(stats.commits).toBe(1);
    dispatch('Edit nodes');
    dispatch('Create');
    expect(texts()).toContain('First draft');
    dispatch('Update');
    expect(texts()).toContain('Final draft');
    dispatch('Remove');
    expect(stats.commits).toBe(5);
    expect(texts()).not.toContain('Final draft');
    expect(texts()).toContain('Card removed');
    close();

    const press = launch();
    press.dispatch('Press');
    press.dispatch('Increment');
    expect(press.texts()).toContain('Presses 1');
    press.close();

    const field = launch();
    field.dispatch('Text input');
    field.dispatch('Name', 'input', 'Ada');
    expect(field.texts()).toContain('Hello Ada');
    field.close();

    const modal = launch();
    modal.dispatch('Modal');
    modal.dispatch('Open dialog');
    expect(modal.stats.showModalCalls).toBe(1);
    expect(modal.texts()).toContain('Confirm choice');
    modal.dispatch('Close dialog');
    expect(modal.texts()).not.toContain('Confirm choice');
    modal.close();

    const remount = launch();
    remount.dispatch('Root lifetime');
    remount.dispatch('Mount again');
    remount.dispatch('Root lifetime');
    expect(remount.texts()).toContain('Mounted 2');
    expect(remount.texts()).not.toContain('Mounted 1');
    remount.close();
  },
);
