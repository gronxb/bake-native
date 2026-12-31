// The generated entries load the renderer's defaults (primitives.css) before the app. The rules of
// `@bake-native/<renderer>/ui` (ui.css) come in through the app and have the same weight as some of
// the defaults, so they win only because they come later.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { prepare } from '../src/build.ts';

const packages = resolve(import.meta.dirname, '../..');
const SCREENS = {
  names: ['home'],
  defaultScreen: 'home',
  entries: [{ name: 'home', entry: 'src/Home', default: true }],
  allHaveEntries: true,
};

for (const renderer of ['react', 'octane']) {
  for (const [kind, screens, app] of [
    ['one app', undefined, renderer === 'react' ? '../src/App.tsx' : '../src/App.tsrx'],
    ['an entry per screen', SCREENS, '../src/Home'],
  ] as const) {
    test(`${renderer}, ${kind}: the entries import the defaults, then the app's stylesheet, then the app`, () => {
      const root = mkdtempSync(join(tmpdir(), 'bake-entry-styles-'));
      onTestFinished(() => rmSync(root, { recursive: true, force: true }));
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/styles.css'), '');
      const defaults = join(packages, renderer, 'src/primitives.css');
      const gen = prepare(root, [], [], renderer, [], [defaults], screens && structuredClone(screens));
      for (const entry of ['native-entry.js', 'web-entry.js']) {
        const imports = [...readFileSync(join(gen, entry), 'utf8').matchAll(/^import (?:.*? from )?(['"].*?['"]);/gm)];
        // The paths are written as JSON or in single quotes.
        const paths = imports.map(([, path]) => (path.startsWith('"') ? JSON.parse(path) : path.slice(1, -1)));
        const order = [defaults, '../src/styles.css', app].map((path) => paths.indexOf(path));
        assert.ok(!order.includes(-1), `${entry} imports ${paths.join(', ')}`);
        assert.deepEqual(
          order,
          order.toSorted((a, b) => a - b),
          entry,
        );
      }
    });
  }
}
