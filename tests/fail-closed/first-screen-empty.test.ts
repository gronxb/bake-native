// What counts as visible on a baked first screen, one kind at a time (rule first-screen-empty).
// Each screen is one route of one app, so each renderer needs one build.
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, repo } from './renderer-app.ts';

const web = `source={{ uri: 'https://example.com' }}`;
const box = (style: string) => `<View style={{ width: 24, height: 24, ${style} }} />`;

/** Each of these is enough alone. */
const VISIBLE = {
  text: '<Text>Loading</Text>',
  'text that sticks out of its box': '<Text style={{ height: 0 }}>Loading</Text>',
  'a field': '<TextInput />',
  'a switch': '<Switch />',
  'a box': box("backgroundColor: 'red'"),
  'a border': box("border: '1px solid red'"),
  'a gradient': box("backgroundImage: 'linear-gradient(red, blue)'"),
  'a shadow': box("boxShadow: '0 2px 8px red'"),
  'an outline': box("outline: '2px solid red'"),
  'an SVG shape': '<svg width="24" height="24"><path d="M2 2h20" stroke="red" /></svg>',
  'a chart': '<Chart points={[0, 0, 24, 24]} style={{ width: 24, height: 24 }} />',
  'a video': '<CustomView customTypeId={2} style={{ width: 24, height: 24 }} />',
  'a native view': `<WebView ${web} style={{ height: 200 }} />`,
  'a native view that sizes itself': '<CustomView customTypeId={4096} />',
  'a header with a title': '<Header title="Home" />',
  'a header with an item': '<Header title="" rightItems={[{ id: "add", title: "Add" }]} />',
  'a tab bar': '<TabBar tabs={[{ id: "home", title: "Home" }]} selected="home" />',
  SwiftUI: '<Host><Text>Inside SwiftUI</Text></Host>',
  'a box that differs in both modes': '<View className="card both" />',
  'text that fades in': '<View className="enter"><Text>Welcome</Text></View>',
};

/** The modes in which each of these shows nothing. */
const EMPTY = {
  nothing: ['<View />', 'light and dark mode'],
  'blank text': ['<Text>{" "}</Text>', 'light and dark mode'],
  'transparent text': ['<Text style={{ color: "transparent" }}>Loading</Text>', 'light and dark mode'],
  'text that is cut off': [
    '<View style={{ height: 0, overflow: "hidden" }}><Text>Loading</Text></View>',
    'light and dark mode',
  ],
  'text under a cover': [`<View><Text>Loading</Text><View className="cover" /></View>`, 'light and dark mode'],
  'an image': [
    '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 24, height: 24 }} />',
    'light and dark mode',
  ],
  'a canvas': ['<CustomView customTypeId={6} style={{ width: 24, height: 24 }} />', 'light and dark mode'],
  'a native view of size 0': [`<WebView ${web} style={{ width: 0, height: 0 }} />`, 'light and dark mode'],
  'a native view that is not displayed': [
    `<WebView ${web} style={{ height: 200, display: 'none' }} />`,
    'light and dark mode',
  ],
  'a header without a title': ['<Header title="" />', 'light and dark mode'],
  'a box in the color of the light page': ['<View className="card light" />', 'light mode'],
  'a box in the color of the dark page': ['<View className="card dark" />', 'dark mode'],
  'text that fades out': ['<View className="leave"><Text>Welcome</Text></View>', 'light and dark mode'],
};

const CSS = `body { background: white; }
.card { width: 40px; height: 40px; }
.both { background: black; }
.light { background: white; }
.dark { background: black; }
.cover { position: absolute; inset: 0; background: white; }
@keyframes enter { from { opacity: 0; } }
@keyframes leave { to { opacity: 0; } }
.enter { animation: enter 300ms; }
.leave { opacity: 0; animation: leave 300ms; }
@media (prefers-color-scheme: dark) { body, .both, .cover { background: black; } .both { background: white; } }`;

for (const [renderer, suffix, before, after] of [
  ['react', 'tsx', 'return ', ';'],
  ['octane', 'tsrx', '', ''],
] as const)
  test(`${renderer}: a first screen needs one visible thing, in light and in dark mode`, (t) => {
    const { root, build, source } = app(t, renderer);
    for (const name of [`@bake-native/${renderer}-router`, '@bake-native/screens'])
      symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
    writeFileSync(join(root, 'src/styles.css'), CSS);
    const component = (name: string, body: string) =>
      `export function ${name}() ${renderer === 'react' ? '' : '@'}{\n  ${before}${body}${after}\n}`;
    const screens = [
      // The first one is the default screen.
      ...Object.entries(EMPTY).map(([name, [body, modes]]) => ({ name, body, modes, options: '' })),
      ...Object.entries(VISIBLE).map(([name, body]) => ({ name, body, modes: '', options: '' })),
      { name: 'bake: false', body: '<View />', modes: '', options: ', bake: false' },
    ];
    const path = (i: number) => `/screen-${i}`;
    const code = `import { Chart, CustomView, Image, Switch, Text, TextInput, View, WebView } from '@bake-native/${renderer}';
import { Header, Host, TabBar } from '@bake-native/${renderer}/ui';
import { createRouter, route, RouterProvider } from '@bake-native/${renderer}-router';
import './styles.css';
${screens.map(({ body }, i) => component(`Screen${i}`, body)).join('\n')}
const router = createRouter([
${screens.map(({ options }, i) => `  route('${path(i)}', { component: Screen${i}${options} }),`).join('\n')}
]);
${component('App', '<RouterProvider router={router} />')}`;
    source(code);
    const result = build('ios');
    assert.ok(result.errors, JSON.stringify(result));
    const line = code.slice(0, code.indexOf('export function App')).split('\n').length;
    const found: Record<string, string> = {};
    for (const error of result.errors) {
      assert.deepEqual(
        [error.id, error.file, error.line],
        ['first-screen-empty', `src/App.${suffix}`, line],
        error.message,
      );
      const [, at, modes] = /^screen "([^"]+)": no visible first frame on ios in ([^:]+):/.exec(error.message)!;
      found[screens.find((_, i) => path(i) === at)!.name] = modes!;
      for (const part of ['bake: false', 'inside a native view'])
        assert.ok(error.message.includes(part), error.message);
    }
    assert.deepEqual(found, Object.fromEntries(Object.entries(EMPTY).map(([name, [, modes]]) => [name, modes])));
  });
