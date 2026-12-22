import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import { buildViews } from './build.ts';
import { FAMILIES, pairs, sequences } from './family-sequence.ts';

const repo = resolve(import.meta.dirname, '../../../..');
const { chromium } = createRequire(join(repo, 'tests/e2e/package.json'))('playwright');
const RED = 'rgb(255, 0, 0)';
const BLUE = 'rgb(0, 0, 255)';
const folder = mkdtempSync(join(tmpdir(), 'signal-style-'));
let browser: any;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
});

const entry = `import { createRoot, flushSync } from 'octane';
import * as views from ${JSON.stringify(join(import.meta.dirname, 'views.tsrx').replaceAll('\\', '/'))};
let root, box;
const target = () => box.querySelector('[data-testid="t"]') ?? document.querySelector('[data-testid="t"]') ?? box.firstElementChild;
globalThis.api = {
  views,
  mount(path, props = {}) {
    root?.unmount(); box?.remove(); views.reset();
    box = document.body.appendChild(document.createElement('div'));
    const view = path.reduce((from, key) => from[key], views);
    root = createRoot(box);
    this.render = (next) => { flushSync(() => root.render(view, next)); };
    this.render(props);
    this.element = target();
    this.writes = [];
    const style = this.element.style, api = this;
    for (const name of ['setProperty', 'removeProperty']) {
      const own = style[name];
      style[name] = function (...args) { api.writes.push(args[0]); return own.apply(this, args); };
    }
    return this.read();
  },
  // A tag compiled to a plain element is bound by Octane itself, which writes in its next task.
  async set(name, value) {
    this.writes.length = 0;
    views[name].set(value);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return this.read();
  },
  // After every step, the element against a fresh one that gets the same style as plain values.
  async family(form, { order, steps, live }) {
    const wrong = [];
    views.step(order, steps[0]);
    root?.unmount(); box?.remove();
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
    const show = (step) => flushSync(() => root.render(views.family[form], { names: order, values: steps[step], step, live }));
    show(0);
    for (const [i, values] of steps.entries()) {
      views.step(order, values);
      await new Promise((resolve) => queueMicrotask(resolve));
      if (form === 'render' || form === 'switch') show(i);
      // A plain style is Octane's to write.
      if (form === 'switch' && i % 2) continue;
      const freshBox = document.body.appendChild(document.createElement('div'));
      const fresh = createRoot(freshBox);
      flushSync(() => fresh.render(views.Fresh, { names: order, values }));
      const got = getComputedStyle(target()), want = getComputedStyle(freshBox.firstElementChild);
      for (const name of want) if (got.getPropertyValue(name) !== want.getPropertyValue(name))
        wrong.push([i, name, got.getPropertyValue(name), want.getPropertyValue(name), JSON.stringify(values)].join(' | '));
      fresh.unmount(); freshBox.remove();
      if (wrong.length) break;
    }
    return wrong;
  },
  read() {
    const style = target()?.style;
    const out = { renders: views.seen.renders, refs: [...views.seen.refs], writes: [...this.writes ?? []], same: target() === this.element };
    if (style) for (const name of style) out[name] = style.getPropertyValue(name);
    return out;
  },
};`;

for (const dev of [true, false]) {
  describe(dev ? 'checked build' : 'release build', () => {
    let page: any;
    beforeAll(async () => {
      const file = join(import.meta.dirname, `.entry-${dev}.tsrx`);
      writeFileSync(file, entry);
      try {
        const code = await buildViews({ target: 'web', dev, entry: file });
        page = await browser.newPage();
        await page.addScriptTag({ type: 'module', content: code });
        await page.waitForFunction(() => (globalThis as any).api, null, { timeout: 5000 });
      } finally {
        rmSync(file);
      }
    });
    const mount = (path: string[], props = {}) =>
      page.evaluate(([path, props]: any) => (globalThis as any).api.mount(path, props), [path, props]);
    const set = (name: string, value: any) =>
      page.evaluate(([name, value]: any) => (globalThis as any).api.set(name, value), [name, value]);
    const render = (props: any) =>
      page.evaluate((props: any) => {
        const { api } = globalThis as any;
        api.render(props);
        return api.read();
      }, props);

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
        const first = await mount(['whole', name]);
        assert.equal(first['background-color'], RED);
        assert.equal(first.opacity, '0.5');
        const next = await set('style$', { backgroundColor: '#0000ff', opacity: 0.5 });
        assert.equal(next['background-color'], BLUE);
        assert.deepEqual(next.writes, ['background-color'], 'only the changed property is written');
        const none = await set('style$', null);
        assert.equal(none.opacity, undefined);
        if (name.startsWith('array')) {
          assert.equal(none['background-color'], 'rgb(0, 255, 0)', 'the entry before the signal shows again');
          assert.equal(none.width, '10px');
          assert.equal(none.height, '7px');
        }
        assert.equal(none.renders, first.renders);
      });
    }

    for (const name of ['object on View', 'object on view', 'View with onLayout', 'beside an RN name', 'in an array']) {
      test(`${name}: a signal in one property`, async () => {
        const first = await mount(['one', name]);
        assert.equal(first.opacity, '0.5');
        const next = await set('opacity$', 0.2);
        assert.equal(next.opacity, '0.2');
        assert.equal(next.width, '10px');
        assert.equal((await set('opacity$', null)).opacity, undefined);
        assert.equal(next.renders, first.renders);
      });
    }

    test('converted values, custom properties and derived styles use the value of the signal', async () => {
      const first = await mount(['Converted']);
      assert.deepEqual(
        [first['font-size'], first['flex-grow'], first['padding-left'], first['padding-right'], first['margin-top']],
        ['0.625rem', '10', '3px', '10px', '1px'],
      );
      assert.equal((await set('size$', 16))['font-size'], '1rem');
      assert.equal((await mount(['CustomProperty']))['--w'], '10');
      assert.equal((await set('size$', 11))['--w'], '11');
      assert.match((await mount(['SafePadding']))['padding-top'], /calc\(.*10px/);
      assert.match((await set('size$', 20))['padding-top'], /calc\(.*20px/);
    });

    test('a CSS text in a signal', async () => {
      await mount(['whole', 'View']);
      const text = await set('style$', 'width: 4px; background-color: #0000ff; --u: "a;b"');
      assert.deepEqual([text.width, text['background-color'], text['--u']], ['4px', BLUE, '"a;b"']);
      assert.equal(text.opacity, undefined);
      assert.equal((await set('style$', { opacity: 1 })).width, undefined);
    });

    test('a List, an Svg and a WebView follow the signal', async () => {
      assert.equal((await mount(['ListStyle']))['background-color'], RED);
      assert.equal((await set('style$', { backgroundColor: '#0000ff' }))['background-color'], BLUE);
      await mount(['SvgStyle']);
      assert.equal((await set('opacity$', 0.3)).opacity, '0.3');
      await mount(['WebFrame']);
      assert.equal((await set('style$', { opacity: 0.3 })).opacity, '0.3');
    });

    test('a change between a signal and a plain style leaves nothing behind', async () => {
      await mount(['Switching'], { live: true });
      await set('style$', { backgroundColor: '#0000ff', height: 9, opacity: 0.1 });
      const plain = await render({ live: false });
      assert.equal(plain.same, true);
      const shown = (read: any) => [read.width, read.opacity, read.height, read['background-color']];
      assert.deepEqual(shown(plain), ['10px', '0.5', undefined, undefined]);
      assert.deepEqual(shown(await set('style$', { opacity: 0.7 })), ['10px', '0.5', undefined, undefined]);
      assert.deepEqual(shown(await render({ live: true })), [undefined, '0.7', undefined, undefined]);
      assert.equal((await set('style$', { opacity: 0.8 })).opacity, '0.8');
    });

    test('a render after a change keeps the current value and writes nothing', async () => {
      await mount(['Rerender'], { n: 1 });
      await set('style$', { opacity: 0.1 });
      await page.evaluate(() => ((globalThis as any).api.writes.length = 0));
      const again = await render({ n: 2 });
      assert.equal(again.opacity, '0.1');
      assert.deepEqual(again.writes, []);
      assert.equal((await set('style$', { opacity: 0.9 })).opacity, '0.9');
    });

    for (const name of ['Rerender', 'TextRefs']) {
      test(name + ': a render with a new style array keeps the ref attached', async () => {
        const first = await mount([name], { n: 1 });
        assert.deepEqual(first.refs, [true]);
        await render({ n: 2 });
        await set('style$', { opacity: 0.1 });
        const again = await render({ n: 3 });
        assert.deepEqual(again.refs, [true], 'the ref callback ran once');
        assert.equal((await set('style$', { opacity: 0.2 })).opacity, '0.2');
        assert.equal(again.same, true);
      });
    }

    for (const array of [false, true]) {
      test('Suspense keeps the element hidden when its signal changes display, array=' + array, async () => {
        const at = (n: number) => ({ n, array });
        await mount(['Suspended'], at(1));
        await set('style$', { display: 'flex', opacity: 0.5 });
        await page.evaluate(() => (globalThis as any).api.views.suspend());
        assert.equal((await render(at(2))).display, 'none');
        const hidden = await set('style$', { display: 'grid', opacity: 0.4 });
        assert.equal(hidden.display, 'none');
        assert.equal((await render(at(3))).display, 'none');
        assert.equal((await set('style$', { display: 'inline-flex', opacity: 0.3 })).display, 'none');
        const shown = await page.evaluate(async () => {
          const { api } = globalThis as any;
          api.views.resume();
          await new Promise((resolve) => setTimeout(resolve, 400));
          return api.read();
        });
        assert.deepEqual([shown.display, shown.opacity, shown.same], ['inline-flex', '0.3', true]);
        assert.equal((await set('style$', { opacity: 0.3 })).display, undefined);
      });
    }

    for (const family of Object.keys(FAMILIES)) {
      for (const form of ['each', 'whole', 'render', 'switch', 'one']) {
        test(`${family}: a change of one property leaves the others as written (${form})`, async () => {
          const runs = form === 'one' ? pairs(family) : sequences(family, 12, 10);
          const wrong = await page.evaluate(
            async ([form, runs]: any) => {
              const out = [];
              for (const run of runs) out.push(await (globalThis as any).api.family(form, run));
              return out;
            },
            [form, runs],
          );
          const failed = wrong.filter((run: string[]) => run.length > 0);
          assert.equal(failed.length, 0, `${failed.length} of ${runs.length} sequences: ${failed[0]?.[0]}`);
        });
      }
    }

    for (const name of ['View', 'view']) {
      test(`<${name}> with an inline object: a shorthand signal keeps the longhand after it`, async () => {
        await mount(['inline', name]);
        const next = await set('opacity$', '8px');
        assert.equal(next['border-top-left-radius'], '0px');
        assert.equal(next['border-top-right-radius'], '8px');
      });
    }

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
        const text = (x: number) =>
          name.startsWith('builder') ? `translate(${x}px, 0px) scale(2)` : `translateX(${x}px) scale(2)`;
        const first = await mount(['part', name]);
        assert.equal(first.transform, text(10));
        const next = await set('size$', 30);
        assert.equal(next.transform, text(30));
        assert.deepEqual(next.writes, ['transform']);
        assert.equal((await set('size$', null)).transform, 'scale(2)', 'only the step without a value is gone');
        const last = await set('size$', 4);
        assert.equal(last.transform, text(4));
        assert.equal(last.renders, first.renders);
      });
    }

    for (const name of ['View', 'view']) {
      test(`a transform of plain steps (${name})`, async () => {
        const { transform } = await mount(['plainSteps', name]);
        assert.equal(transform, 'translateX(10px) translateY(50%) rotate(45deg) scale(2)');
      });
    }

    test('a signal in a part of an offset', async () => {
      assert.match((await mount(['Offset']))['box-shadow'], / 10px 1px 0px/);
      assert.match((await set('size$', 30))['box-shadow'], / 30px 1px 0px/);
    });

    test('a signal in one branch of a condition', async () => {
      await mount(['Either'], { on: true });
      assert.equal((await set('opacity$', 0.2)).opacity, '0.2');
      assert.equal((await render({ on: false })).opacity, '1');
    });

    for (const name of ['View', 'view', 'array']) {
      test(`a signal in a text throws with the name of the property (${name})`, async () => {
        await assert.rejects(mount(['text', name]), /Style "(transform|width)" has a signal inside a text/);
      });
    }

    test('an element that is gone gets no more writes', async () => {
      await mount(['Gone'], { shown: true });
      await render({ shown: false });
      assert.deepEqual((await set('style$', { opacity: 0.1 })).writes, []);
    });

    for (const name of ['KeyboardAwareScrollView', 'KeyboardAwareScrollViewContent', 'Column', 'Button']) {
      test(`${name} refuses a signal`, async () => {
        await assert.rejects(
          mount(['refused', name]),
          /<(KeyboardAwareScrollView|Column|Button)> does not support a signal in style/,
        );
      });
    }

    test('server output has the first value', async () => {
      const file = join(folder, `server-${dev}.mjs`);
      writeFileSync(file, await buildViews({ target: 'web', dev, server: true }));
      const views: any = await import(/* @vite-ignore */ pathToFileURL(file).href);
      const { renderToString }: any = await import('octane/server');
      const html = async (view: any) => {
        const result = await renderToString(view, {});
        return String(result.html ?? result);
      };
      for (const name of Object.keys(views.whole)) {
        const text = await html(views.whole[name]);
        assert.match(text, /background-color:\s*#ff0000/, name);
        assert.doesNotMatch(text, /object Object|revision/, name);
      }
      for (const name of Object.keys(views.one)) assert.match(await html(views.one[name]), /opacity:\s*0?\.5/, name);
    });
  });
}
