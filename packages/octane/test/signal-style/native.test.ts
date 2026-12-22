import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeAll, beforeEach, describe, test, vi } from 'vitest';
import { STYLE_KEY } from '../../../core/src/signal/style-keys.js';
import { buildViews } from './build.ts';

const RED = 0xffff0000;
const BLUE = 0xff0000ff;
const GREEN = 0xff00ff00;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
    const value = (node: any, name: string) => node.styles.get((STYLE_KEY as any)[name])?.value;
    const color = (node: any) => {
      const read = value(node, 'backgroundColor');
      return read === undefined ? undefined : read >>> 0;
    };
    async function mount(view: any, props = {}) {
      const result = testing.render(view, { props, platform: 'ios' });
      await settle();
      const node = find(result.host._root) ?? result.host._root.children[0];
      return { result, node, stats: result.host._stats };
    }

    for (const name of [
      'View',
      'Text',
      'view',
      'text',
      'View with ref',
      'View with onLayout',
      'Text with numberOfLines',
      'SafeAreaView',
      'Pressable',
      'Pressable with ref',
      'TouchableOpacity',
      'ScrollView',
      'TextInput',
      'multiline TextInput',
      'Switch',
      'ActivityIndicator',
      'Image',
      'ImageBackground',
      'Modal',
      'CustomView',
      'Chart',
      'KeyboardAvoidingView',
      'KeyboardStickyView',
      'array',
      'array on view',
    ]) {
      test(`${name}: a signal as style shows its first value and each change, without a render`, async () => {
        const { node, stats } = await mount(views.whole[name]);
        assert.equal(color(node), RED);
        assert.equal(value(node, 'opacity'), 0.5);
        const renders = views.seen.renders;
        const commits = stats.commits;
        const calls = stats.styleCalls;

        views.style$.set({ ...views.NEXT, opacity: 0.5 });
        await settle();
        assert.equal(color(node), BLUE);
        assert.equal(stats.commits, commits + 1);
        if (calls !== undefined) assert.equal(stats.styleCalls, calls + 1, 'only the changed property is written');

        views.style$.set(null);
        await settle();
        assert.equal(value(node, 'opacity'), undefined);
        if (name.startsWith('array')) {
          assert.equal(color(node), GREEN, 'the entry before the signal shows again');
          assert.equal(value(node, 'width'), 10);
          assert.equal(value(node, 'height'), 7);
        }
        assert.equal(views.seen.renders, renders);
      });
    }

    for (const name of ['object on View', 'object on view', 'View with onLayout', 'beside an RN name', 'in an array']) {
      test(`${name}: a signal in one property`, async () => {
        const { node } = await mount(views.one[name]);
        assert.equal(value(node, 'opacity'), 0.5);
        const renders = views.seen.renders;
        views.opacity$.set(0.2);
        await settle();
        assert.equal(value(node, 'opacity'), 0.2);
        assert.equal(value(node, 'width'), 10);
        assert.equal(views.seen.renders, renders);
        views.opacity$.set(null);
        await settle();
        assert.equal(value(node, 'opacity'), undefined);
      });
    }

    test('a property with a converted value converts the value of its signal', async () => {
      const { node } = await mount(views.Converted);
      const read = () =>
        ['fontSize', 'flexGrow', 'paddingLeft', 'paddingRight', 'marginTop'].map((name) => {
          const entry = node.styles.get((STYLE_KEY as any)[name]);
          return entry && [entry.value, entry.unit];
        });
      const signal = read();
      const { octaneStyle } = await import('../../src/style.js');
      const { encodePropsStyles } = (await import('../../../core/src/signal/style-keys.js')) as any;
      const plain = encodePropsStyles({
        style: octaneStyle({ fontSize: 10, flex: 10, paddingHorizontal: 10, paddingLeft: 3, marginTop: 1 }),
      });
      assert.deepEqual(
        signal,
        ['fontSize', 'flexGrow', 'paddingLeft', 'paddingRight', 'marginTop'].map((name) => {
          const entry = plain.get((STYLE_KEY as any)[name]);
          return entry && [entry.value, entry.unit];
        }),
      );
    });

    test('a derived style calculates with the value of a signal', async () => {
      const { node } = await mount(views.SafePadding);
      assert.match(node.attrs.get('style') ?? '', /padding-top:\s*calc\(.*safe-area-inset-top.*10px/);
      views.size$.set(20);
      await settle();
      assert.match(node.attrs.get('style') ?? '', /20px/);
      const modal = await mount(views.ModalOrder);
      assert.equal(value(modal.node, 'zIndex'), 20);
    });

    test('a whole signal beside a signal in one property', async () => {
      views.style$.set({ width: 3 });
      const { node } = await mount(views.Mixed);
      views.opacity$.set(0.1);
      await settle();
      assert.equal(value(node, 'opacity'), 0.1);
      assert.equal(value(node, 'width'), 3);
    });

    test('a List and an Svg follow the signal', async () => {
      const list = await mount(views.ListStyle);
      assert.equal(color(list.node), RED);
      const svg = await mount(views.SvgStyle);
      views.opacity$.set(0.3);
      await settle();
      assert.equal(value(svg.node, 'opacity'), 0.3);
    });

    test('a change between a signal and a plain style leaves nothing behind', async () => {
      const { result, node } = await mount(views.Switching, { live: true });
      views.style$.set({ backgroundColor: '#0000ff', height: 9 });
      await settle();
      result.rerender(views.Switching, { props: { live: false } });
      await settle();
      const plain = () => ['width', 'opacity', 'height', 'backgroundColor'].map((name) => value(node, name));
      assert.deepEqual(plain(), [10, 0.5, undefined, undefined]);
      views.style$.set(views.NEXT);
      await settle();
      assert.deepEqual(plain(), [10, 0.5, undefined, undefined]);
      result.rerender(views.Switching, { props: { live: true } });
      await settle();
      assert.equal(color(node), BLUE);
      assert.equal(value(node, 'width'), undefined);
    });

    test('Suspense keeps the element hidden when its signal or a render changes display', async () => {
      const { result, node } = await mount(views.Suspended, { n: 1 });
      const NONE = 3;
      views.style$.set({ display: 'flex', opacity: 0.5 });
      await settle();
      const flex = value(node, 'display');
      assert.notEqual(flex, NONE);
      views.suspend();
      result.rerender(views.Suspended, { props: { n: 2 } });
      await settle();
      assert.equal(value(node, 'display'), NONE);
      views.style$.set({ display: 'none', opacity: 0.4 });
      await settle();
      views.style$.set({ display: 'flex', opacity: 0.3 });
      await settle();
      assert.equal(value(node, 'display'), NONE, 'still hidden');
      result.rerender(views.Suspended, { props: { n: 3 } });
      await settle();
      assert.equal(value(node, 'display'), NONE, 'still hidden after a render');
      views.style$.set({ opacity: 0.2 });
      await settle();
      assert.equal(value(node, 'display'), NONE, 'still hidden without a display of its own');
      views.style$.set({ display: 'flex', opacity: 0.2 });
      views.resume();
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(value(node, 'display'), flex);
      assert.equal(value(node, 'opacity'), 0.2);
    });

    for (const name of [
      'View',
      'view',
      'array',
      'Image',
      'variable',
      'variable on view',
      'builder',
      'builder on view',
      'builder in a variable',
    ]) {
      test(`a signal in a step of a transform (${name})`, async () => {
        const { node, stats } = await mount(views.part[name]);
        const transform = () => ['translateX', 'scaleX', 'scaleY'].map((key) => value(node, key));
        assert.deepEqual(transform(), [10, 2, 2]);
        const { renders } = views.seen;
        const { commits } = stats;
        views.size$.set(30);
        await settle();
        assert.deepEqual(transform(), [30, 2, 2]);
        assert.equal(stats.commits, commits + 1);
        views.size$.set(null);
        await settle();
        assert.deepEqual(transform(), [undefined, 2, 2], 'only the step without a value is gone');
        views.size$.set(4);
        await settle();
        assert.deepEqual(transform(), [4, 2, 2]);
        assert.equal(views.seen.renders, renders);
      });
    }

    test('a signal in a part of an offset', async () => {
      const { node } = await mount(views.Offset);
      const before = JSON.stringify([...node.styles]);
      views.size$.set(30);
      await settle();
      const after = JSON.stringify([...node.styles]);
      views.size$.set(10);
      await settle();
      assert.notEqual(after, before);
      assert.equal(JSON.stringify([...node.styles]), before);
    });

    test('a signal in one branch of a condition', async () => {
      const { node } = await mount(views.Either, { on: true });
      views.opacity$.set(0.2);
      await settle();
      assert.equal(value(node, 'opacity'), 0.2);
    });

    for (const name of ['View', 'view', 'array']) {
      test(`a signal in a text throws with the name of the property (${name})`, async () => {
        await assert.rejects(mount(views.text[name]), /Style "(transform|width)" has a signal inside a text/);
      });
    }

    for (const name of ['KeyboardAwareScrollView', 'KeyboardAwareScrollViewContent', 'Column', 'Button']) {
      test(`${name} refuses a signal`, async () => {
        await assert.rejects(
          mount(views.refused[name]),
          /<(KeyboardAwareScrollView|Column|Button)> does not support a signal in style/,
        );
      });
    }

    test('React and plain JavaScript refuse a signal in style', async () => {
      const { createStyleEngine } = (await import('../../../core/src/style.js')) as any;
      const { encodePropsStyles } = (await import('../../../core/src/signal/style-keys.js')) as any;
      const engine = createStyleEngine(dev);
      const kind = engine.styleKind('View');
      const sheet = engine.StyleSheet.create({ base: { width: 10 } }).base;
      const { style$, opacity$ } = views;
      for (const style of [
        style$,
        [style$],
        [sheet, style$],
        [{ width: 1 }, [style$]],
        { opacity: opacity$ },
        [sheet, { opacity: opacity$ }],
        { '--x': opacity$ },
        { transform: [{ scale: opacity$ }] },
      ]) {
        assert.throws(() => engine.hostStyle(kind, style), /is a signal/);
      }
      for (const style of [
        style$,
        { opacity: opacity$ },
        { transform: opacity$ },
        { transform: [{ scale: opacity$ }] },
        [{ width: 1 }, { opacity: opacity$ }],
      ]) {
        assert.throws(() => encodePropsStyles({ style }), /is a signal/);
      }
    });
  });
}
