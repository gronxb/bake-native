// The first route of a native app has a loader: what the build bakes, in both renderers.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { previewCommit } from '../src/build-preview.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { preflight } from '../src/build.ts';
import { app, RENDERERS, type Renderer } from './built-app.ts';

const NAMED = `import('./About').then((m) => ({ default: m.About }))`;
const READY = {
  'the default export': `() => import('./About')`,
  'a named export': `() => ${NAMED}`,
  // As in the guide.
  'the component of a named export': `() => import('./About').then((file) => file.About)`,
  'an async function': `async () => { await null; return ${NAMED}; }`,
};
const NOT_READY = {
  'a timer': [
    `() => new Promise((done) => setTimeout(() => done(${NAMED}), 0))`,
    /^The route "\/" waits for a timer or a request before its component is there, and a bake has neither\. Load the component with `import\(\)` alone, or set `bake: false` on the route\.$/,
  ],
  'a load that fails': [`() => Promise.reject(new Error('offline'))`, /: The route "\/" did not load: offline$/],
  'a loader that throws': [`() => { throw new Error('offline'); }`, /: The route "\/" did not load: offline$/],
} as const;

/** The first screen that the build bakes for the app. */
async function bake(renderer: Renderer, loader: string) {
  const extension = renderer === 'react' ? 'tsx' : 'tsrx';
  const body = (jsx: string) => (renderer === 'react' ? `{ return ${jsx}; }` : `@{ ${jsx} }`);
  const about = `import { Text } from '@bake-native/${renderer}';
export function About() ${body('<Text>About ready</Text>')}
export default About;
`;
  const root = app(
    renderer,
    { [`src/About.${extension}`]: about },
    `import { createRouter, route, RouterProvider } from '@bake-native/${renderer}-router';
const router = createRouter([route('/', { lazy: ${loader} })]);
export default function App() ${body('<RouterProvider router={router} />')}
`,
  );
  const before = process.env.NODE_ENV;
  onTestFinished(() => {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  });
  process.env.NODE_ENV = 'production';
  const options = {
    command: 'build',
    root,
    renderer,
    targets: ['windows'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    bake: true,
    resumable: false,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
    css: {},
    out: join(root, '.bake/out'),
  };
  const pre = await preflight(options);
  assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
  const sources = await buildNativeSources({ ...options, ...pre.opts }, pre.gen, 'windows', pre.tools);
  const preview = previewCommit(
    sources.js,
    `src/App.${extension}`,
    sources.css,
    'windows',
    true,
    [393, 852],
    undefined,
    false,
    sources.split?.lazyChunkCode,
  );
  const texts = (node: any): string[] => [
    ...(node.text ? [String(node.text)] : []),
    ...node.children.flatMap((child: any) => texts(child)),
  ];
  return { preview, texts: texts(preview.mockBn._root) };
}

for (const renderer of RENDERERS) {
  for (const [name, loader] of Object.entries(READY))
    test(`${renderer}: the baked first screen has the content of a first route that loads ${name}`, async () => {
      const { preview, texts } = await bake(renderer, loader);
      assert.deepEqual([preview.loadError, texts], [undefined, ['About ready']]);
    });

  for (const [name, [loader, message]] of Object.entries(NOT_READY))
    test(`${renderer}: a first route that has ${name} is named, and nothing is baked for it`, async () => {
      const { preview } = await bake(renderer, loader);
      assert.match(preview.loadError ?? '', message);
      assert.equal(preview.mockBn._root.children.length, 0);
    });
}
