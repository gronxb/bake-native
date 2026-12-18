// `bake run <native target>` builds the app for production, then starts `bake dev` in the same
// process; `bake dev --once` serves the web target for development, then builds its native targets
// for production. @tailwindcss/postcss reads NODE_ENV (it optimizes in production) but keys its
// per-stylesheet cache by file, so the second mode got the first mode's cache entry: an empty
// stylesheet, and the native check then read `@import "tailwindcss"`, `@source` and `@theme` as
// written. Every native build of one process must see the stylesheet Tailwind writes for its mode,
// and dev must accept what build accepts (Tailwind's `rounded-full` is `calc(infinity * 1px)` in
// development and 2147483647px in production).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** An app whose stylesheet is Tailwind v4, with the repository's packages and Tailwind installed. */
function tailwindApp(): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-dev-tailwind-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const modules = join(root, 'node_modules');
  mkdirSync(modules);
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(modules, name), 'junction');
  // The shadcn example installs Tailwind (the root package does not).
  const pkg = (name: string) => realpathSync(join(repo, 'examples/react-shadcn-base/node_modules', name));
  symlinkSync(pkg('tailwindcss'), join(modules, 'tailwindcss'), 'junction');
  mkdirSync(join(modules, '@tailwindcss'));
  symlinkSync(pkg('@tailwindcss/postcss'), join(modules, '@tailwindcss/postcss'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write('postcss.config.mjs', `export default { plugins: { '@tailwindcss/postcss': {} } };\n`);
  // Utilities only: Tailwind's preflight and theme carry selectors native targets reject unless
  // the app lists them under css.webOnly, which this test is not about.
  write('src/styles.css', `@import "tailwindcss/utilities.css" layer(utilities) source("./");\n`);
  write(
    'src/App.tsx',
    `import React from 'react';
import { View, Text } from '@bake-native/react';
import './styles.css';
export function App() {
  return (
    <View className="rounded-full flex">
      <Text>pill</Text>
    </View>
  );
}
`,
  );
  return root;
}

async function nativeCss(root: string, mode: 'build' | 'dev'): Promise<string> {
  process.env.NODE_ENV = mode === 'dev' ? 'development' : 'production';
  const opts = {
    command: mode,
    root,
    targets: ['ios'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    bake: false,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
    out: join(root, '.bake', mode),
  };
  const pre = await preflight(opts);
  assert.equal(pre.report.ok, true);
  const sources = await buildNativeSources(
    { ...opts, ...pre.opts, ...(mode === 'dev' && { hmr: {} }) },
    pre.gen,
    'ios',
    pre.tools,
  );
  return sources.css;
}

test(
  'one process builds Tailwind CSS for production and development alike, and dev accepts rounded-full',
  { timeout: 120_000 },
  async () => {
    const root = tailwindApp();
    const cwd = process.cwd();
    const nodeEnv = process.env.NODE_ENV;
    onTestFinished(() => {
      process.chdir(cwd);
      if (nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnv;
    });
    // Tailwind looks for class names from the working directory, as `bake dev` and `bake build` run.
    process.chdir(root);

    // `bake run`: the production build, then build 1 of `bake dev`; then `bake dev --once` the other
    // way round (development first, production after).
    for (const mode of ['build', 'dev', 'build'] as const) {
      const css = await nativeCss(root, mode);
      assert.match(css, /\.rounded-full[^{]*\{\s*border-radius:\s*2147483647px;?\s*\}/, `${mode}: rounded-full`);
      assert.match(css, /\.flex[^{]*\{\s*display:\s*flex/, `${mode}: flex`);
      assert.doesNotMatch(css, /infinity|@source|@import\s+"tailwindcss/, `${mode}: lowered Tailwind output`);
    }
  },
);
