// The web implementations of an app's modules are registered before any code of the app runs, also
// when the bundler moves what the app and an `import()` share into files that run before the entry.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { app, build, open, RENDERERS, type Renderer } from './built-app.ts';

const MODULE = {
  'native/echo/Echo.native.ts': `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Echo extends NativeModule {
  ping(text: string): string;
}
export const Echo = NativeModuleRegistry.getEnforcing<Echo>('Echo');
`,
  // It shares a module with the app.
  'native/echo/Echo.web.ts': `import { registerWebModule } from '@bake-native/core';
import { greeting } from '../../src/greeting';
registerWebModule('Echo', { ping: (text: string) => greeting + text });
`,
  'src/greeting.ts': `export const greeting = 'pong ';\n`,
  // A CommonJS library, as React is one: every screen imports it.
  'src/library.cjs': `exports.separator = '|';\n`,
};
const component = (renderer: Renderer, name: string, body: string) =>
  renderer === 'react' ? `export function ${name}() { return ${body}; }\n` : `export function ${name}() @{ ${body} }\n`;

/** An app whose first screen calls the module while its file loads. `load` is what the app does with an `import()`. */
function files(renderer: Renderer, load: string) {
  const ext = renderer === 'react' ? 'tsx' : 'tsrx';
  const text = `import { Text } from '@bake-native/${renderer}';\nimport { separator } from './library.cjs';\n`;
  return {
    source: `${text}import { Home } from './Home.${ext}';\n${load}\nexport const parts = separator;\n${component(renderer, 'App', '<Home />')}`,
    all: {
      ...MODULE,
      [`src/Home.${ext}`]: `${text}import { NativeModuleRegistry } from '@bake-native/core';
import { Echo } from '../native/echo/Echo.native';
const early = Echo.ping('early') + separator + (NativeModuleRegistry.get('Echo') !== null);
${component(renderer, 'Home', `<Text>{early + '|' + Echo.ping('drawn')}</Text>`)}`,
      'src/other.ts': `import { Echo } from '../native/echo/Echo.native';
import { greeting } from './greeting';
export const seen = async () => Echo.ping('other') + '|' + greeting;
`,
      // A menu that is loaded by an import() and loads the app and its first screen the same way. For it
      // the bundler moves the screen, the spec and the registry into a file that runs before the entry's.
      [`src/Menu.${ext}`]: `${text}const screens = [() => import('./App.${ext}'), () => import('./Home.${ext}')];
export const seen = async () => (await Promise.all(screens.map((load) => load()))).map((m) => typeof (m.App ?? m.Home)).join(separator);
${component(renderer, 'Menu', `<Text>{String(screens.length)}</Text>`)}`,
    },
  };
}
const load = (file: string) =>
  `import('./${file}').then((m) => m.seen()).then((seen) => { (globalThis as any).seen = seen; });`;
const APPS = [
  ['no import()', '', undefined],
  ['an import()', load('other.ts'), 'pong other|pong '],
  ['an import() that loads the app and its screen again', load('Menu.EXT'), 'function|function'],
] as const;

for (const renderer of RENDERERS)
  for (const [name, code, seen] of APPS)
    test(`${renderer}, ${name}: a web module is registered before the app's code`, async () => {
      const { source, all } = files(renderer, code.replace('EXT', renderer === 'react' ? 'tsx' : 'tsrx'));
      const root = app(renderer, all, source);
      await build(root, renderer, 'production', ['web']);
      const page = await open(root);
      const errors: string[] = [];
      page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.reload();
      // A page that failed stays empty: the comparison below says so, with the error.
      await page
        .waitForFunction(
          (seen: string | undefined) =>
            document.querySelector('#root')?.textContent && (globalThis as any).seen === seen,
          seen,
          { timeout: 5000 },
        )
        .catch(() => {});
      const got = await page.evaluate(() => [document.querySelector('#root')?.textContent, (globalThis as any).seen]);
      assert.deepEqual({ errors, got }, { errors: [], got: ['pong early|true|pong drawn', seen] });
    });
