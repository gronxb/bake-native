// The stylesheet of the shadcn templates in both build modes. In development Tailwind writes the condition of
// `@import ... supports(not (-bake-native: true))` as `@supports (not (-bake-native: true))`; in production it
// drops the outer brackets. The preflight behind it is for the web only, so native must accept both.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, build, RENDERERS, repo } from './built-app.ts';

for (const renderer of RENDERERS) {
  for (const mode of ['development', 'production']) {
    test(`${renderer}-shadcn: the stylesheet builds for ${mode}`, { timeout: 120_000 }, async () => {
      const sheet = readFileSync(
        join(repo, `packages/create-bake-app/templates/${renderer}-shadcn/src/styles.css`),
        'utf8',
      ).replace(/__PRIMARY(?:_DARK)?__/g, 'black');
      const jsx = '<View className="flex" />';
      const source = `import { View } from '@bake-native/${renderer}';
export default function App() ${renderer === 'react' ? `{ return (${jsx}); }` : `@{ ${jsx} }`}
`;
      const css = await build(app(renderer, { 'src/styles.css': sheet }, source), renderer, mode, ['windows']);
      assert.match(css, /\.flex[^{]*\{\s*display:\s*flex/);
      // The condition of the preflight is in the sheet, as this mode writes it. Others stand before it.
      const condition = /@supports([^{]*)\{\s*@layer preflight/.exec(css)?.[1].replace(/\s/g, '');
      assert.equal(condition, mode === 'development' ? '(not(-bake-native:true))' : 'not(-bake-native:true)');
    });
  }
}
