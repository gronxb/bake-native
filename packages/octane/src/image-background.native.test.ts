import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

const { ImageBackground } = await loadPrimitives('ios', 'components');

const render = (props: object) => {
  const { root, commands } = createTestRoot();
  try {
    root.render(ImageBackground, props);
    const created = (type: string) => commands.find((c: any) => c.op === 'create' && c.type === type)!.props;
    return { box: created('bake-container'), picture: created('bake-image') };
  } finally {
    root.unmount();
  }
};

test('ImageBackground sends its box a class to style and its picture a place behind the children', () => {
  const { box, picture } = render({ source: 'cover.png' });
  assert.equal(box.class, 'bake-image-background');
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
    class: 'hero',
    style: { position: 'absolute' },
    imageStyle: { width: '50%', opacity: 0.5 },
  });
  assert.equal(box.class, 'bake-image-background hero');
  assert.equal(box.style.position, 'absolute');
  assert.partialDeepStrictEqual(picture.style, { width: '50%', height: '100%', opacity: 0.5, zIndex: -1 });
});
