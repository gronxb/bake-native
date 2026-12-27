// A route with a loader on the web: the screen before stays until the next one is there, in both renderers.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, RENDERERS, type Renderer } from './built-app.ts';

const LOADERS = {
  'the default export': `() => import('./About')`,
  'a named export': `() => import('./About').then((m) => ({ default: m.About }))`,
  // As in the guide.
  'the component of a named export': `() => import('./About').then((file) => file.About)`,
};

function source(renderer: Renderer, loader: string): Record<'App' | 'About', string> {
  const body = (jsx: string, before = '') =>
    renderer === 'react' ? `{ ${before} return ${jsx}; }` : `@{ ${before} ${jsx} }`;
  return {
    App: `import { createRouter, route, RouterProvider, useRouter } from '@bake-native/${renderer}-router';
import { Pressable, Text } from '@bake-native/${renderer}';
function Home() ${body(`<Pressable testID="go" onPress={() => router.push('/about')}><Text>Home</Text></Pressable>`, 'const router = useRouter();')}
const router = createRouter([route('/', { component: Home }), route('/about', { lazy: ${loader} })]);
export default function App() ${body('<RouterProvider router={router} />')}
`,
    About: `import { Text } from '@bake-native/${renderer}';
export function About() ${body('<Text>About ready</Text>')}
export default About;
`,
  };
}

for (const renderer of RENDERERS)
  for (const [name, loader] of Object.entries(LOADERS))
    test(`${renderer}: a route that loads ${name} opens without an empty frame`, { timeout: 120_000 }, async () => {
      const files = source(renderer, loader);
      const extension = renderer === 'react' ? 'tsx' : 'tsrx';
      const root = app(renderer, { [`src/About.${extension}`]: files.About }, files.App);
      await build(root, renderer, 'production', ['web']);
      const page = await open(root);
      const errors: string[] = [];
      page.on('pageerror', (error: Error) => errors.push(error.message));
      const seen = await page.evaluate(async () => {
        const texts: string[] = [];
        const look = () => {
          const text = document.body.innerText.trim();
          if (text !== texts.at(-1)) texts.push(text);
        };
        new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
        look();
        (document.querySelector('[data-testid="go"]') as HTMLElement).click();
        const end = performance.now() + 2000;
        while (performance.now() < end && !texts.at(-1)?.includes('About ready'))
          await new Promise((frame) => requestAnimationFrame(frame));
        look();
        return texts;
      });
      assert.deepEqual(errors, []);
      assert.equal(seen.includes(''), false, `the texts on the screen: ${JSON.stringify(seen)}`);
      assert.match(seen.at(-1)!, /About ready/);
    });

for (const renderer of RENDERERS)
  test(
    `${renderer}: a route that does not load leaves the app running, and opens later`,
    { timeout: 120_000 },
    async () => {
      const files = source(renderer, LOADERS['the default export']);
      const extension = renderer === 'react' ? 'tsx' : 'tsrx';
      const root = app(renderer, { [`src/About.${extension}`]: files.About }, files.App);
      await build(root, renderer, 'production', ['web']);
      const page = await open(root);
      const errors: string[] = [];
      page.on('pageerror', (error: Error) => errors.push(error.message));
      const text = () => page.evaluate(() => document.body.innerText.trim());
      await page.getByTestId('go').waitFor();
      await page.route('**/*.js', (request: { abort(): Promise<void> }) => request.abort());
      const failed = page.waitForEvent('pageerror');
      await page.getByTestId('go').click();
      await failed;
      assert.equal(await text(), 'Home');
      assert.equal(errors.length, 1);
      assert.match(errors[0], /^The route "\/about" did not load: ./);
      await page.unroute('**/*.js');
      await page.getByTestId('go').click();
      await page.getByText('About ready').waitFor({ timeout: 5000 });
      assert.equal(errors.length, 1);
    },
  );
