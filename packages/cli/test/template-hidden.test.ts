// `hidden` in an app made from the shadcn template: it wins over a class such as `flex`, as the preflight of
// Tailwind says. Native does not load the preflight, so the template's own sheet has the rule for it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, build, open, openNative, read, RENDERERS, repo } from './built-app.ts';

for (const renderer of RENDERERS) {
  const sheet = readFileSync(
    join(repo, `packages/create-bake-app/templates/${renderer}-shadcn/src/styles.css`),
    'utf8',
  ).replace(/__PRIMARY(?:_DARK)?__/g, 'black');
  const jsx = `<View testID="page">
    <View className="flex" hidden testID="hidden" />
    <View className="flex" hidden={false} testID="shown" />
  </View>`;
  const source = `import { View } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (${jsx}); }` : `@{ ${jsx} }`}
`;
  for (const mode of ['production', 'development'])
    test(`${renderer}-shadcn: \`hidden\` wins over the class \`flex\`, ${mode}`, { timeout: 120_000 }, async () => {
      const root = app(renderer, { 'src/styles.css': sheet }, source);
      const css = await build(root, renderer, mode);
      const wanted = { hidden: ['display'], shown: ['display'] };
      const expected = { hidden: 'none', shown: 'flex' };
      const native = `<bake-container hidden class="flex" data-testid="hidden"></bake-container>
        <bake-container class="flex" data-testid="shown"></bake-container>`;
      const web = await open(root);
      assert.deepEqual(
        { web: await read(web, wanted), native: await read(await openNative(css, native), wanted) },
        { web: expected, native: expected },
      );
      // A web-only file can have an element of the page itself. The browser opens this one for find in page.
      await web.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', '<div hidden="until-found" id="found"></div>');
      });
      assert.deepEqual(await read(web, { found: ['display'] }), { found: 'block' });
    });
}
