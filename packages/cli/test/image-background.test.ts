// The picture of an `ImageBackground` has the size of its box and lies behind every child, without a `position`
// from the app, on web and native. The app's own `position` wins, from `style` and from a class.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, openNative, RENDERERS, TAILWIND, type Renderer } from './built-app.ts';

// Wider and lower than every box below, so a picture with its natural size is seen.
const PICTURE =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22500%22 height=%2210%22%3E%3Crect width=%22500%22 height=%2210%22 fill=%22%237e22ce%22/%3E%3C/svg%3E';
/** The utility `absolute` is in a cascade layer, `.pinned` is not. The image rule is the one of Tailwind's preflight. */
const STYLES = `${TAILWIND}
@supports not (-bake-native: true) { @layer base { img { max-width: 100%; height: auto; } } }
.pinned { position: absolute; top: 300px; left: 30px; width: 100px; height: 50px; }
`;
const PAGE = { width: 400, height: 600 };

type Box = { name?: string; style?: Record<string, string | number>; imageStyle?: Record<string, string | number> };
/** Every box is in a page that is taller than the box. No box lies over another, or its picture would be on top there. */
const BOXES: Record<string, Box> = {
  plain: { style: { height: 60 } },
  styled: { style: { position: 'absolute', top: 130, left: 20, width: 120, height: 40 } },
  utility: { name: 'absolute', style: { top: 200, left: 10, width: 80, height: 30 } },
  classed: { name: 'pinned' },
  half: { style: { height: 60 }, imageStyle: { width: '50%' } },
};
/** The box, its picture, and what lies on top at the middle of its text: `[x, y, width, height]` in the page. */
const EXPECTED = {
  plain: { position: 'relative', box: [0, 0, 400, 60], picture: [0, 0, 400, 60], top: 'text' },
  styled: { position: 'absolute', box: [20, 130, 120, 40], picture: [20, 130, 120, 40], top: 'text' },
  utility: { position: 'absolute', box: [10, 200, 80, 30], picture: [10, 200, 80, 30], top: 'text' },
  classed: { position: 'absolute', box: [30, 300, 100, 50], picture: [30, 300, 100, 50], top: 'text' },
  half: { position: 'relative', box: [0, 60, 400, 60], picture: [0, 60, 200, 60], top: 'text' },
};

const source = (renderer: Renderer) => {
  const boxes = Object.entries(BOXES).map(([id, { name, style, imageStyle }]) => {
    const props = [
      name && `${renderer === 'react' ? 'className' : 'class'}="${name}"`,
      style && `style={${JSON.stringify(style)}}`,
      imageStyle && `imageStyle={${JSON.stringify(imageStyle)}}`,
    ];
    return `<ImageBackground testID="${id}" source={PICTURE} ${props.filter(Boolean).join(' ')}><Text>text</Text></ImageBackground>`;
  });
  const page = JSON.stringify({ position: 'relative', ...PAGE });
  const body = `<View testID="page" style={${page}}>${boxes.join('\n')}</View>`;
  return `import { ImageBackground, Text, View } from '@bake-native/${renderer}';
const PICTURE = '${PICTURE}';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`;
};

const css = (style: Record<string, string | number> = {}) =>
  Object.entries(style)
    .map(([key, value]) => `${key}: ${typeof value === 'number' && key !== 'z-index' ? `${value}px` : value};`)
    .join(' ');
const FILL = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, width: '100%', height: '100%' };
/** The same page as both renderers build it on a native target (image-background.native.test.ts). */
const native = `<bake-container data-testid="page" style="${css({ position: 'relative', width: 400, height: 600 })}">${Object.entries(
  BOXES,
)
  .map(
    ([id, { name = '', style, imageStyle }]) =>
      `<bake-container class="bake-image-background ${name}" data-testid="${id}" style="${css(style)}">` +
      `<bake-image style="${css({ ...FILL, 'z-index': -1, ...imageStyle })}"></bake-image>` +
      `<bake-text>text</bake-text></bake-container>`,
  )
  .join('')}</bake-container>`;

const measure = (page: any) =>
  page.evaluate(async (ids: string[]) => {
    const find = (id: string) => document.querySelector(`[data-testid="${id}"]`);
    for (let i = 0; i < 200 && !ids.every(find); i++) await new Promise((r) => setTimeout(r, 20));
    await Promise.all([...document.images].map((image) => image.decode()));
    const from = find('page')!.getBoundingClientRect();
    const rect = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x - from.x, y - from.y, width, height].map(Math.round);
    };
    return Object.fromEntries(
      ids.map((id) => {
        const [picture, text] = find(id)!.children;
        const at = text.getBoundingClientRect();
        const hit = document.elementFromPoint(at.x + 4, at.y + at.height / 2);
        return [
          id,
          {
            position: getComputedStyle(find(id)!).position,
            box: rect(find(id)!),
            picture: rect(picture),
            top: hit === text ? 'text' : hit === picture ? 'picture' : `${hit?.tagName}`,
          },
        ];
      }),
    );
  }, Object.keys(BOXES));

for (const renderer of RENDERERS) {
  test(
    `${renderer}: the picture of an ImageBackground fills its box behind the text, on web and native`,
    { timeout: 120_000 },
    async () => {
      const root = app(renderer, { 'src/styles.css': STYLES }, source(renderer));
      const sheet = await build(root, renderer);
      assert.deepEqual(
        { web: await measure(await open(root)), native: await measure(await openNative(sheet, native)) },
        { web: EXPECTED, native: EXPECTED },
      );
    },
  );
}
