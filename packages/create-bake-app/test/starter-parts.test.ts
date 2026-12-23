// The ready-made parts keep their look in every new app: a starter with cascade layers names the parts'
// layer (`bake-ui`) between its reset and its own classes. Without that line the build stops.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { configBuildFields } from '../../cli/cli/config/cli-args.ts';
import { loadBakeConfig } from '../../cli/cli/config/loader.ts';
import { build, install, open, openNative, read } from '../../cli/test/built-app.ts';
import { createApp } from '../src/create.ts';
import { RENDERERS, TEMPLATES } from '../src/templates.ts';

/** What the tags and the button draw on native. */
const NATIVE = `<input type="checkbox" role="switch" data-testid="switch">
<input type="checkbox" role="switch" class="w-20" data-testid="own">
<bake-container class="bake-ui-slider" data-testid="slider"><bake-container class="bake-ui-slider-track"></bake-container><bake-container class="bake-ui-slider-thumb"></bake-container></bake-container>
<bake-container class="bake-ui-button bake-ui-button-filled" data-testid="button">Save</bake-container>`;

for (const renderer of RENDERERS)
  for (const template of TEMPLATES)
    test(`${renderer}-${template}: the ready-made parts keep their look`, { timeout: 120_000 }, async () => {
      const root = mkdtempSync(join(tmpdir(), 'bake-starter-parts-'));
      onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
      createApp({ dir: root, name: 'sample', renderer, template, targets: ['web', 'windows'] });
      install(root);
      rmSync(join(root, 'src/dashboard'), { recursive: true, force: true });
      const attribute = renderer === 'react' ? 'className' : 'class';
      const body = `<view>
  <switch value={false} testID="switch" />
  <switch value={false} testID="own" ${attribute}="w-20" />
  <slider value={0.5} testID="slider" />
  <Host><Button label="Save" testID="button" /></Host>
</view>`;
      writeFileSync(
        join(root, `src/App.${renderer === 'react' ? 'tsx' : 'tsrx'}`),
        `import { Button, Host } from '@bake-native/${renderer}/ui';
export default function App() ${renderer === 'react' ? `{ return (${body}); }` : `@{ ${body} }`}
`,
      );
      const config = configBuildFields(await loadBakeConfig(root));
      const css = await build(root, renderer, 'production', ['web', 'windows'], config);
      const look = async (page: any) => ({
        ...(await read(page, {
          switch: ['width', 'height'],
          own: ['width'],
          slider: ['width', 'height'],
          button: ['padding-left', 'border-top-left-radius'],
        })),
        ...(await page.evaluate(() => {
          const style = (query: string) => getComputedStyle(document.querySelector(query)!);
          const thumb = style('.bake-ui-slider-thumb');
          return {
            thumb: [thumb.width, thumb.marginLeft, thumb.borderTopWidth].join(' '),
            line: style('.bake-ui-slider-track').backgroundColor,
          };
        })),
      });
      const expected = {
        switch: '51px 31px',
        own: template === 'shadcn' ? '80px' : '51px',
        slider: '160px 28px',
        button: '16px 10px',
        thumb: '24px -12px 1px',
        line: 'rgba(120, 120, 128, 0.32)',
      };
      const web = await open(root);
      assert.deepEqual(await look(web), expected, 'web');
      assert.deepEqual(await look(await openNative(css, NATIVE)), expected, 'native');
      const track = await web.evaluate(
        () => getComputedStyle(document.querySelector('[data-testid="switch"]')!).backgroundColor,
      );
      assert.equal(track, 'rgba(120, 120, 128, 0.32)', 'the track of a switch on the web');
    });
