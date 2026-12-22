// A baked first screen that shows nothing fails the build (first-screen-empty), through the real
// `bake check`. What counts as visible is tested in Rust (bake-core first_screen/tests.rs); here one
// build checks many screens at once, so every case is one screen of the same app.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const RENDERERS = ['react', 'octane'] as const;
type Renderer = (typeof RENDERERS)[number];

/** Runs `bake check` on an app and gives the first-screen-empty errors of `target`. */
async function check(
  renderer: Renderer,
  { app, css = '', config = {} }: { app: string; css?: string; config?: object },
  target = 'ios',
) {
  const root = mkdtempSync(join(tmpdir(), `bake-first-screen-${renderer}-`));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  writeFileSync(join(root, 'package.json'), '{ "name": "first-screen", "private": true, "type": "module" }');
  writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), app);
  writeFileSync(join(root, 'src/styles.css'), css);
  // Red pixels, transparent and opaque, and a drawing.
  for (const [file, png] of [
    ['clear', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DAAAAEAQEAtXZJLAAAAABJRU5ErkJggg=='],
    ['ink', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg=='],
  ])
    writeFileSync(join(root, 'src', file + '.png'), Buffer.from(png, 'base64'));
  writeFileSync(
    join(root, 'src/icon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="red"/></svg>',
  );
  writeFileSync(
    join(root, 'bake.config.ts'),
    `export default ${JSON.stringify({ renderer, targets: ['ios', 'android'], ...config })};`,
  );
  const bin = join(repo, 'packages/cli/dist/bake.js');
  const args = [bin, 'check', '--target', target, '--json'];
  const result = await new Promise<{ stdout: string; stderr: string }>((done) =>
    execFile(process.execPath, args, { cwd: root, maxBuffer: 16 << 20 }, (_error, stdout, stderr) =>
      done({ stdout, stderr }),
    ),
  );
  assert.ok(result.stdout, result.stderr);
  const report = JSON.parse(result.stdout).targets[target];
  const errors: { id: string; file: string; line: number; message: string }[] = report.errors ?? [];
  assert.deepEqual(
    errors.filter((e) => e.id !== 'first-screen-empty'),
    [],
    result.stdout,
  );
  assert.equal(report.ok, errors.length === 0, result.stdout);
  return errors;
}

/** An app with one screen per entry of `screens` (name -> JSX). */
function screensApp(renderer: Renderer, screens: Record<string, string>, imports = ''): string {
  const pkg = `@bake-native/${renderer}`;
  const names = Object.keys(screens);
  const component = (name: string) => `Screen${names.indexOf(name)}`;
  const define = (name: string, jsx: string) =>
    renderer === 'react'
      ? `function ${component(name)}() { return <>${jsx}</>; }`
      : `function ${component(name)}() @{ <>${jsx}</> }`;
  const last = `<${component(names.at(-1)!)} />`;
  const others = names.slice(0, -1);
  // React's compiler wants explicit branches, Octane's takes the component from a map.
  const branches = others.map((n) => `if (screen() === '${n}') return <${component(n)} />;`).join('\n');
  const map = `const Active = { ${names.map((n) => `'${n}': ${component(n)}`).join(', ')} }[screen()];`;
  const octane = others.length ? `${map} <Active />` : last;
  return `import { ActivityIndicator, Image, Switch, Text, TextInput, View, WebView, screen } from '${pkg}';
${imports}
${Object.entries(screens)
  .map(([name, jsx]) => define(name, jsx))
  .join('\n')}
export function App() ${
    renderer === 'react'
      ? `{
${branches}
return ${last}; }`
      : `@{ ${octane} }`
  }
`;
}

const IMAGES = `import ink from './ink.png';
import clear from './clear.png';
import icon from './icon.svg';`;

/** The screens of `screens` the check reports as empty, with the message. */
async function emptyScreens(renderer: Renderer, screens: Record<string, string>, css: string) {
  const errors = await check(renderer, {
    app: screensApp(renderer, screens, IMAGES),
    css,
    config: { screens: Object.keys(screens) },
  });
  return new Map(
    errors.map((e) => [/^.*?screen "([^"]+)": no visible first frame/.exec(e.message)?.[1] ?? e.message, e.message]),
  );
}

const PAGE = 'body { margin: 0; background-color: #563416; }';
const SVG = (body: string) => `<svg width="32" height="24">${body}</svg>`;

describe.concurrent.each(RENDERERS)('%s', (renderer) => {
  const cls = renderer === 'react' ? 'className' : 'class';

  test('every screen without visible content is reported, and no other', async () => {
    const visible = {
      text: '<Text>Loading profile</Text>',
      box: `<View ${cls}="dot red" />`,
      field: '<TextInput placeholder="Loading profile" />',
      spinner: '<ActivityIndicator />',
      'text-over-cover': `<View ${cls}="cover" /><Text ${cls}="above">Loading profile</Text>`,
      'svg-shape': SVG('<circle cx="12" cy="12" r="10" fill="red" />'),
      'image-and-text': '<Image source="https://example.com/profile.png" /><Text>Loading profile</Text>',
    };
    const empty = {
      'no-children': '<View />',
      'empty-text': '<Text></Text>',
      'plain-box': `<View ${cls}="dot" />`,
      'still-spinner': '<ActivityIndicator animating={false} />',
      transparent: `<View ${cls}="dot clear" />`,
      faded: `<View ${cls}="faded"><Text>Loading profile</Text></View>`,
      'page-color': `<View ${cls}="dot page" />`,
      'off-screen': `<View ${cls}="dot red away" />`,
      'full-cover': `<View ${cls}="cover" />`,
      'cover-in-cover': `<View ${cls}="cover"><View ${cls}="cover black" /></View>`,
      'framed-cover': `<View ${cls}="cover framed" />`,
      'text-under-cover': `<Text>Loading profile</Text><View ${cls}="cover" />`,
      'svg-clear': SVG('<circle cx="12" cy="12" r="10" fill="transparent" />'),
    };
    const css = `${PAGE}
.dot { width: 24px; height: 24px; }
.red { background-color: red; }
.clear { background-color: transparent; }
.page { background-color: #563416; }
.faded { opacity: 0; }
.away { transform: translateX(10000px); }
.cover { position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; background-color: white; }
.black { background-color: black; }
.framed { border: 4px solid red; border-radius: 24px; box-shadow: 0 2px 8px red; }
.above { position: absolute; }`;
    const found = await emptyScreens(renderer, { ...visible, ...empty }, css);
    assert.deepEqual([...found.keys()], Object.keys(empty));
  });

  test('what comes after the first frame does not count, but a painted box around it does', async () => {
    const REMOTE = '<Image source="https://example.com/profile.png" />';
    const WEB = '<WebView html="<h1>Help</h1>" />';
    const later = {
      bundled: `<Image source={ink} ${cls}="dot" />`,
      clear: `<Image source={clear} ${cls}="dot" />`,
      drawing: `<Image source={icon} ${cls}="dot" />`,
      nested: `<View><Image source={ink} ${cls}="dot" /></View>`,
      remote: REMOTE,
      background: `<View ${cls}="dot photo" />`,
      web: WEB,
      'page-colored-box': `<View ${cls}="box page">${REMOTE}</View>`,
      'full-screen-box': `<View ${cls}="cover">${WEB}</View>`,
    };
    const visible = {
      'image-in-box': `<View ${cls}="box">${REMOTE}</View>`,
      'colored-image': `<Image source={ink} ${cls}="box" />`,
      'web-in-box': `<View ${cls}="box">${WEB}</View>`,
    };
    const css = `${PAGE}
.dot { width: 24px; height: 24px; }
.photo { background-image: url('https://example.com/profile.png'); }
.box { width: 24px; height: 24px; background-color: #ddd; }
.page { background-color: #563416; }
.cover { position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; background-color: black; }`;
    const found = await emptyScreens(renderer, { ...visible, ...later }, css);
    assert.deepEqual([...found.keys()], Object.keys(later));
    for (const [name, message] of found) {
      const web = name === 'web' || name === 'full-screen-box';
      assert.match(message, web ? /: only a WebView, which attaches after/ : /: only an image, which is decoded after/);
      assert.match(message, /\n- .*background color[^]*\n- .*visible text[^]*\n- .*firstScreen: 'empty'/);
      assert.match(message, /images decode asynchronously/);
    }
  });

  test('one small control on an embedded screen without a page color is visible', async () => {
    const app = screensApp(renderer, { default: '<Switch value={false} />' });
    assert.deepEqual(await check(renderer, { app }), []);
  });

  test('each color scheme is checked, and the message names the one that is empty', async () => {
    const screens = {
      both: `<Text ${cls}="day">Day</Text><Text ${cls}="night">Night</Text>`,
      day: `<Text ${cls}="day">Day</Text>`,
      night: `<Text ${cls}="night">Night</Text>`,
    };
    const css = `@media (prefers-color-scheme: light) { .night { display: none; } }
@media (prefers-color-scheme: dark) { .day { display: none; } }`;
    const errors = await check(renderer, {
      app: screensApp(renderer, screens),
      css,
      config: { screens: Object.keys(screens) },
    });
    assert.equal(errors.length, 2);
    assert.match(errors[0].message, /screen "day": no visible first frame at 800×600 in dark mode/);
    assert.match(errors[1].message, /screen "night": no visible first frame at 800×600 in light mode/);
  });

  test('the error is at the component and says what to render while data loads', async () => {
    const app =
      renderer === 'react'
        ? `import { Suspense, use } from 'react'; import { View } from '@bake-native/react';
const profile = new Promise(() => {});
function Profile() { return use(profile); }
export function App() { return <View><Suspense fallback={null}><Profile /></Suspense></View>; }`
        : `import { useState } from 'octane';
import { Text } from '@bake-native/octane';

export function App() @{ const [name] = useState(''); <Text>{name}</Text> }`;
    const [error, ...rest] = await check(renderer, { app });
    assert.deepEqual(rest, []);
    assert.deepEqual([error.file, error.line], [renderer === 'react' ? 'src/App.tsx' : 'src/App.tsrx', 4]);
    assert.match(error.message, renderer === 'react' ? /Suspense fallback/ : /@pending branch/);
    assert.match(error.message, /visible text outside SVG/);
    assert.match(error.message, /images decode asynchronously/);
    assert.match(error.message, /comes from data, render a loading text or skeleton/);
    assert.match(error.message, /firstScreen: 'empty'/);
  });

  test("firstScreen: 'empty' accepts an empty screen and rejects one that shows something", async () => {
    const app = screensApp(renderer, { main: '<View />', camera: '<View />', home: '<Text>Home</Text>' });
    const errors = await check(renderer, {
      app,
      config: { screens: { main: {}, camera: { firstScreen: 'empty' }, home: { firstScreen: 'empty' } } },
    });
    assert.equal(errors.length, 2);
    assert.match(errors[0].message, /screen "main": no visible first frame/);
    assert.match(errors[1].message, /screen "home": firstScreen: 'empty' is set, but the screen shows something/);

    const single = screensApp(renderer, { default: '<View />' });
    assert.deepEqual(await check(renderer, { app: single, config: { firstScreen: 'empty' } }), []);
  });

  test('a screen that is empty on one platform fails only there', async () => {
    const app = screensApp(renderer, {
      default: "<Text>{import.meta.env.BAKE_TARGET === 'ios' ? 'Home' : ''}</Text>",
    });
    assert.deepEqual(await check(renderer, { app }, 'ios'), []);
    assert.match((await check(renderer, { app }, 'android'))[0].message, /^.*no visible first frame/);

    const config = { firstScreen: { android: 'empty' } };
    assert.deepEqual(await check(renderer, { app, config }, 'ios'), []);
    assert.deepEqual(await check(renderer, { app, config }, 'android'), []);
  });
});
