import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeAll, beforeEach, describe, test, vi } from 'vitest';
import { buildViews } from './build.ts';
import { FAMILIES, NOT_ON_NATIVE, pairs, sequences } from './family-sequence.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

for (const dev of [true, false]) {
  describe(dev ? 'checked build' : 'release build', () => {
    let views: any;
    let testing: any;

    beforeAll(async () => {
      vi.stubGlobal('__BAKE_DEV__', dev);
      vi.resetModules();
      testing = await import('../../../testing-octane/src/index.js');
      views = await import(
        /* @vite-ignore */ 'data:text/javascript,' + encodeURIComponent(await buildViews({ target: 'ios', dev }))
      );
    });
    afterAll(() => vi.unstubAllGlobals());
    beforeEach(() => views.reset());
    afterEach(() => testing.cleanup());

    const find = (node: any, id = 't'): any =>
      node.attrs?.get('data-testid') === id || node.testID === id
        ? node
        : (node.children ?? []).map((child: any) => find(child, id)).find(Boolean);
    async function mount(view: any, props = {}) {
      const result = testing.render(view, { props, platform: 'ios' });
      await settle();
      const node = find(result.host._root) ?? result.host._root.children[0];
      return { result, node, stats: result.host._stats };
    }

    // The host takes numbers and one CSS text. Rust resolves them, in the order of the text, so an
    // element is right when it has what a fresh element with that style has.
    for (const family of Object.keys(FAMILIES)) {
      for (const form of ['each', 'whole', 'render', 'switch', 'one']) {
        test(`${family}: a change of one property leaves the others as written (${form})`, async () => {
          const shown = (node: any) => [Object.fromEntries(node.styles), node.attrs.get('style') || undefined];
          const runs = form === 'one' ? pairs(family, NOT_ON_NATIVE) : sequences(family, 12, 10, NOT_ON_NATIVE);
          for (const { order, steps, live } of runs) {
            views.step(order, steps[0]);
            const props = (step: number) => ({ names: order, values: steps[step], step, live });
            const { result, node } = await mount(views.family[form], props(0));
            for (const [i, values] of steps.entries()) {
              views.step(order, values);
              if (form === 'render' || form === 'switch') result.rerender(views.family[form], { props: props(i) });
              await settle();
              const other = testing.render(views.Fresh, { props: { names: order, values }, platform: 'ios' });
              const fresh = find(other.host._root, 'fresh');
              assert.deepEqual(shown(node), shown(fresh), `step ${i}: ${JSON.stringify(values)}`);
              other.unmount();
            }
            result.unmount();
          }
        });
      }
    }
  });
}
