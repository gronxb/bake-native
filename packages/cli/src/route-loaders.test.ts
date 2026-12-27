import assert from 'node:assert/strict';
import { test } from 'vitest';
import { lowerRouteLoaders } from './route-loaders.ts';

const chunks = ['require("about")', '__toESM(require("about"))', '/* @__PURE__ */ __toESM(require("about"))'];
const forms: [string, (chunk: string) => string, string][] = [
  ['an arrow', (chunk) => `() => ${chunk}`, ''],
  ['an arrow without spaces', (chunk) => `()=>${chunk}`, ''],
  ['a function', (chunk) => `function() { return ${chunk}; }`, ''],
  ['a function without a semicolon', (chunk) => `function(){return ${chunk}}`, ''],
  ['a function on three lines', (chunk) => `function() {\n  return ${chunk};\n}`, '\n\n'],
];
const places: [string, (loader: string) => string][] = [
  ['the only option', (loader) => `route("/about", { ${loader} });\nnext();`],
  ['the last option', (loader) => `route("/about", { bake: false, ${loader} });\nnext();`],
  ['the last option on its own line', (loader) => `route("/about", {\n  bake: false,\n  ${loader}\n});\nnext();`],
  ['the first option', (loader) => `route("/about", { ${loader}, bake: false });\nnext();`],
  ['the last option of minified code', (loader) => `r("/about",{bake:!1,${loader}});n();`],
  ['the first option of minified code', (loader) => `r("/about",{${loader},bake:!1});n();`],
];
const loaders = ['lazy', '__bnLoad'].flatMap((key) =>
  chunks.flatMap((chunk) =>
    forms.flatMap(([form, callback, lines]) =>
      places.map(([place, wrap]) => ({ key, chunk, form, callback, lines, place, wrap })),
    ),
  ),
);

test.each(loaders)('$key: $chunk in $form, $place', ({ key, chunk, callback, lines, wrap }) => {
  assert.equal(
    lowerRouteLoaders(wrap(`${key}: () => Promise.resolve().then(${callback(chunk)})`)),
    wrap(`${key}: () => ${chunk}${lines}`),
  );
});

test('every route of a list is lowered on its own', () => {
  const list = (load: (id: string) => string) =>
    `[route("/a", { lazy: () => ${load('a')} }), route("/b", { lazy: () => ${load('b')} })]`;
  assert.equal(
    lowerRouteLoaders(list((id) => `Promise.resolve().then(() => require("${id}"))`)),
    list((id) => `require("${id}")`),
  );
});

test.each([
  ['goes on with the module', 'lazy: () => Promise.resolve().then(() => require("about")).then((n) => n.about)'],
  [
    'picks an export',
    'lazy: () => Promise.resolve().then(() => __toESM(require("about"))).then((m) => ({ default: m.A }))',
  ],
  ['has a rejection handler', 'lazy: () => Promise.resolve().then(() => require("about"), failed)'],
  ['reads a member', 'lazy: () => Promise.resolve().then(() => require("about").default)'],
  ['gives __toESM a second argument', 'lazy: () => Promise.resolve().then(() => __toESM(require("about"), 1))'],
  ['loads no chunk', 'lazy: () => Promise.resolve().then(() => about_exports)'],
  ['chooses a chunk', 'lazy: () => Promise.resolve().then(() => signedIn ? require("me") : require("login"))'],
  ['is another option', 'load: () => Promise.resolve().then(() => require("about"))'],
])('a loader that %s stays as it is', (_, loader) => {
  for (const code of [`route("/about", { ${loader} });`, `route("/about", { ${loader}, bake: false });`]) {
    assert.equal(lowerRouteLoaders(code), code);
  }
});
