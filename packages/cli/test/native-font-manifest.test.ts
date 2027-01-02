// A font of an `@font-face` rule that is only for the web is not in a native bundle: no entry in
// `manifest.json#fonts` and no file. The web build keeps the rule and its file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { fontAssets } from '../src/build-css.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const FONT = join(repo, 'packages/core/fonts/GeistMono-Italic-Variable.ttf');

const WEB = 'not (-bake-native: true)';
const NATIVE = '(-bake-native: true)';
const face = (name: string) => `@font-face { font-family: "${name}"; src: url("./${name}.ttf"); }`;
const within = (conditions: string[], css: string) =>
  conditions.reduceRight((inner, condition) => `${condition} {\n${inner}\n}`, css);

/** Each font, and the at-rules around its rule from the outside in. */
const FONTS: Record<'native' | 'web', Record<string, string[]>> = {
  native: {
    Plain: [],
    NativeOnly: [`@supports ${NATIVE}`],
    NotWeb: [`@supports not (${WEB})`],
    NestedNative: [`@supports ${NATIVE}`, '@media (min-width: 1px)', `@supports (${NATIVE})`],
    EitherHost: [`@supports (${WEB}) or (display: flex)`],
  },
  web: {
    WebOnly: [`@supports ${WEB}`],
    Bracketed: [`@supports (${WEB})`],
    ThreeTimesNot: [`@supports not (not (${WEB}))`],
    NestedWeb: [`@supports ${WEB}`, '@media (min-width: 1px)', '@supports (display: flex)'],
    WebInNative: [`@supports ${NATIVE}`, `@supports ${WEB}`],
    NativeInWeb: [`@supports ${WEB}`, `@supports ${NATIVE}`],
    WebAndMore: [`@supports (${WEB}) and (display: flex)`],
  },
};
const names = { native: Object.keys(FONTS.native), web: Object.keys(FONTS.web) };
const REMOTE = 'https://fonts.example.com/remote.woff2';
const STYLES = [
  within([`@supports ${WEB}`], `@font-face { font-family: Remote; src: url("${REMOTE}"); }`),
  ...Object.entries({ ...FONTS.web, ...FONTS.native }).map(([name, around]) => within(around, face(name))),
  '.app { width: 10px; }',
].join('\n');

function app(): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-native-fonts-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import './styles.css';\nexport default function App() { return <view className="app"><text>App</text></view>; }`,
  );
  writeFileSync(join(root, 'src/styles.css'), STYLES);
  for (const name of [...names.native, ...names.web]) copyFileSync(FONT, join(root, `src/${name}.ttf`));
  return root;
}

function build(root: string, targets: string[]) {
  const args = [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '-t', targets.join(), '--json'];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(status, 0, stderr + stdout);
}

/** `fonts/Plain-0123abcd.ttf` -> `Plain` */
const fontName = (file: string) => /([^/\\]+)-[0-9a-f]{8}\.ttf$/.exec(file)?.[1] ?? file;

test('bake build leaves the fonts of web-only rules out of every native bundle', () => {
  const root = app();
  const targets = ['ios', 'android', 'mac', 'windows'];
  build(root, targets);
  for (const target of targets) {
    const dist = join(root, 'dist', target);
    const { fonts } = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    assert.deepEqual(fonts.map((font: any) => font.family).sort(), [...names.native].sort(), target);
    for (const font of fonts)
      for (const { url } of font.sources) {
        assert.equal(fontName(url), font.family, target);
        assert.ok(existsSync(join(dist, url)), `${target}: ${url}`);
      }
    assert.deepEqual(readdirSync(join(dist, 'fonts')).map(fontName).sort(), [...names.native].sort(), target);
  }
}, 180_000);

test('bake build for the web keeps the web-only rules and their fonts', () => {
  const root = app();
  build(root, ['web']);
  const files = readdirSync(join(root, 'dist/web'), { recursive: true, encoding: 'utf8' });
  const css = files
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(join(root, 'dist/web', file), 'utf8'))
    .join('\n');
  assert.ok(css.includes(REMOTE), css);
  for (const name of names.web) assert.match(css, new RegExp(`font-family:\\s*"?${name}\\b`), name);
}, 180_000);

test('a web-only rule keeps the URL as the app wrote it', () => {
  const root = app();
  const fonts = fontAssets(root);
  const css = `${within([`@supports ${WEB}`], face('WebOnly'))}\n${face('Plain')}`;
  const { code } = fonts.plugin.transform.handler(css, join(root, 'src/styles.css'))!;
  const out = fonts.finish(code, join(root, 'out'));
  assert.deepEqual(fonts.errors, []);
  assert.deepEqual(
    out.fonts.map((font) => font.family),
    ['Plain'],
  );
  assert.deepEqual(Object.keys(out.files).map(fontName), ['Plain']);
  assert.deepEqual(out.sources, [join(root, 'src/Plain.ttf')]);
  assert.ok(out.css.includes('url("./WebOnly.ttf")'), out.css);
});
