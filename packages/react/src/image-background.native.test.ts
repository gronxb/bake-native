import assert from 'node:assert/strict';
import { test } from 'vitest';

// The build defines the target; primitives.js reads it when it loads.
globalThis.__BAKE_TARGET__ = 'ios';
const { createElement: h } = await import('react');
const { reactRenderer } = await import('./native-reconciler.js');
const { ImageBackground } = await import('./components.js');

const render = (props: object) => {
  const commands: any[] = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: () => false },
    updates: { classify: () => 'update' },
    getPublicInstance: (_: unknown, id: number) => ({ id }),
    prepareBatch: (_: unknown, batch: any) => ({ apply: () => commands.push(...batch.commands) }),
  });
  try {
    root.render(() => h(ImageBackground, props), {});
    const created = (type: string) => commands.find((c) => c.op === 'create' && c.type === type).props;
    return { box: created('bake-container'), picture: created('bake-image') };
  } finally {
    root.dispose();
  }
};

test('ImageBackground sends its box a class to style and its picture a place behind the children', () => {
  const { box, picture } = render({ source: 'cover.png' });
  assert.equal(box.className, 'bake-image-background');
  assert.equal(box.style?.position, undefined, 'a `position` in the style would win over a class of the app');
  assert.partialDeepStrictEqual(picture.style, {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    zIndex: -1,
  });
});

test("ImageBackground keeps the app's class, style and imageStyle", () => {
  const { box, picture } = render({
    source: 'cover.png',
    className: 'hero',
    style: { position: 'absolute' },
    imageStyle: { width: '50%', opacity: 0.5 },
  });
  assert.equal(box.className, 'bake-image-background hero');
  assert.equal(box.style.position, 'absolute');
  assert.partialDeepStrictEqual(picture.style, { width: '50%', height: '100%', opacity: 0.5, zIndex: -1 });
});
