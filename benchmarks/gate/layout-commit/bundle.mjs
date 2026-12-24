// node bundle.mjs <checkout> <file> : page.js with the session of that checkout, for Hermes. Vite is the checkout's own, with the settings of its
// native build that change the code (packages/bundler-vite/src/native-build.ts): es2020, not minified, no code of a development build.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout, file] = process.argv.slice(2).map((path) => resolve(path));
const { build } = await import(pathToFileURL(createRequire(join(checkout, 'package.json')).resolve('vite')).href);
const built = await build({
  configFile: false,
  root: import.meta.dirname,
  publicDir: false,
  logLevel: 'warn',
  resolve: { alias: { 'gate:session': join(checkout, 'packages/core/src/signal/signal-driver.js') } },
  define: { __BAKE_DEV__: 'false' },
  build: {
    write: false,
    minify: false,
    target: 'es2020',
    lib: { entry: join(import.meta.dirname, 'page.js'), formats: ['iife'], name: 'LayoutCommit' },
  },
});
const output = [built].flat().flatMap((result) => result.output);
if (output.length !== 1) throw new Error(`${output.length} files, expected one`);
writeFileSync(file, output[0].code);
