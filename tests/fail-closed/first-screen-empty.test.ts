// What counts as visible on a baked first screen, one kind at a time (rule first-screen-empty).
// Each screen is one route of one app, so each renderer needs one build.
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, firstFrame, repo } from './renderer-app.ts';

const web = `source={{ uri: 'https://example.com' }}`;
const box = (style: string) => `<View style={{ width: 24, height: 24, ${style} }} />`;

const WHITE = `<View style={{ height: 2000, backgroundColor: 'white' }} />`;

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
  'a faint shadow': `<View style={{ margin: 40, height: 40, backgroundColor: 'white', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }} />`,
  'a triangle of a border': box(
    "width: 0, height: 0, borderTop: '10px solid transparent', borderBottom: '10px solid transparent', borderLeft: '16px solid red'",
  ),
  'a turned hairline': box("height: 0.5, backgroundColor: 'red', transform: 'rotate(90deg)'"),
  'an SVG shape wider than the screen': '<svg width="5000" height="24"><path d="M2 2h4900" stroke="red" /></svg>',
  'positioned text before a white box': `<View><View style={{ position: 'absolute' }}><Text>Hello</Text></View>${WHITE}</View>`,
  'text with a z-index in a wrapper before a white box': `<View><View><View style={{ position: 'relative', zIndex: 1, height: 20, marginBottom: -20 }}><Text>Hello</Text></View></View>${WHITE}</View>`,
  'a visible child of a hidden box': `<View style={{ visibility: 'hidden' }}><View style={{ visibility: 'visible' }}><Text>Hello</Text></View></View>`,
  'text that no box around it cuts off': `<View style={{ height: 0, overflow: 'hidden' }}><View style={{ position: 'absolute', top: 80 }}><Text>Hello</Text></View></View>`,
  'text that fades in': '<View className="enter"><Text>Welcome</Text></View>',
  'text that shows only for a moment': '<View className="blink"><Text>Welcome</Text></View>',
  'text above a white cover': `<View><View style={{ position: 'absolute', zIndex: 10 }}><Text>Hello</Text></View><View className="cover" /></View>`,
  'a box placed from the page': `<View><View style={{ height: 800 }} /><View><View style={{ position: 'absolute', top: 600, left: 64, width: 50, height: 12, backgroundColor: 'red' }} /></View></View>`,
  'an SVG shape outside its box': `<svg width="1" height="1" style={{ overflow: 'visible' }}><circle cx="100" cy="100" r="30" fill="red" /></svg>`,
  'the second of two rings': box("boxShadow: '0 0 0 2px white, 0 0 0 4px red'"),
  'one color in the middle of a gradient': `<View className="cover" style={{ backgroundImage: 'linear-gradient(white, white 20%, white 40%, red 50%, white 60%, white 80%, white)' }} />`,
  'the shadow of transparent text': `<Text style={{ color: 'transparent', textShadow: '0 0 4px red' }}>Hello</Text>`,
  'a small difference of color': box("backgroundColor: '#fefefe'"),
  'an image': '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 24, height: 24 }} />',
  'an image without a size': '<Image source={{ uri: "https://example.com/a.png" }} />',
  'an image with only a width': '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 24 }} />',
  'an image as high as a box without a height':
    '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: "100%", height: "100%" }} />',
  'a header without a title': '<Header title="" />',
};

const none = (body: string, modes = 'light and dark mode', options = '', setup = '') => ({
  body,
  modes,
  options,
  setup,
});

/** The modes in which each of these certainly shows nothing. */
const EMPTY = {
  nothing: none('<View />'),
  'empty text': none("<Text>{''}</Text>"),
  'blank text': none("<Text>{' '}</Text>"),
  'a no-break space': none("<Text>{'\\u00a0'}</Text>"),
  'transparent text': none("<Text style={{ color: 'transparent' }}>Loading</Text>"),
  'text with opacity 0': none('<Text style={{ opacity: 0 }}>Loading</Text>'),
  'text that is not displayed': none("<Text style={{ display: 'none' }}>Loading</Text>"),
  'text scaled to nothing': none("<View style={{ transform: 'scale(0)' }}><Text>Loading</Text></View>"),
  'text that is still empty': none(
    "<Text onPress={() => setText('Loaded')}>{text}</Text>",
    undefined,
    '',
    "const [text, setText] = useState('');",
  ),
  'a list of no items': none(
    '<List data={items} estimatedItemHeight={40} renderItem={() => <Text>Row</Text>} style={{ flex: 1 }} />',
    undefined,
    '',
    'const items: string[] = [];',
  ),
  'a container of an empty fallback': none(
    "<View style={{ flex: 1, padding: 16 }}><View style={{ flex: 1, backgroundColor: 'transparent' }} /></View>",
  ),
  'a white box on white': none(`<View className="card both-page" />`),
  'text under a later cover': none('<View style={{ flex: 1 }}><Text>Loading</Text><View className="cover" /></View>'),
  'a box outside the screen': none(
    `<View style={{ position: 'absolute', left: -900, width: 24, height: 24, backgroundColor: 'red' }} />`,
  ),
  'an SVG shape without a fill': none('<svg width="24" height="24"><circle cx="12" cy="12" r="6" fill="none" /></svg>'),
  'a canvas': none('<CustomView customTypeId={6} style={{ width: 24, height: 24 }} />'),
  'a native view of size 0': none(`<WebView ${web} style={{ width: 0, height: 0 }} />`),
  'an image of size 0': none('<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 0, height: 0 }} />'),
  'a native view that is not displayed': none(`<WebView ${web} style={{ height: 200, display: 'none' }} />`),
  'a box in the color of the light page': none('<View className="card light" />', 'light mode'),
  'a box in the color of the dark page': none('<View className="card dark" />', 'dark mode'),
  'text hidden in light mode': none('<Text className="not-light">Loading</Text>', 'light mode'),
  'text hidden in dark mode': none('<Text className="not-dark">Loading</Text>', 'dark mode'),
  'text with visibility: hidden in dark mode': none('<Text className="unseen-dark">Loading</Text>', 'dark mode'),
};

/** These show nothing either, but the build is not certain. It lets them pass. */
const NOT_CERTAIN = {
  'text that is cut off': "<View style={{ height: 0, overflow: 'hidden' }}><Text>Loading</Text></View>",
  'text outside the screen': "<View style={{ position: 'absolute', left: -900 }}><Text>Loading</Text></View>",
  'text that fades out': '<View className="leave"><Text>Welcome</Text></View>',
  'text in the color of the page': '<Text className="page-color">Loading</Text>',
  // The build does not draw an SVG.
  'a hidden SVG shape':
    '<svg width="24" height="24"><g visibility="hidden"><circle cx="12" cy="12" r="6" fill="red" /></g></svg>',
  'an SVG shape outside the SVG': '<svg width="24" height="24"><circle cx="1000" cy="12" r="6" fill="red" /></svg>',
  'an SVG shape under a white one':
    '<svg width="24" height="24"><circle cx="12" cy="12" r="6" fill="red" /><rect width="24" height="24" fill="white" /></svg>',
  // It does not know what a picture or a native view shows.
  'a transparent image':
    '<Image source={{ uri: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" }} style={{ width: 24, height: 24 }} />',
  'a blank native view': '<CustomView customTypeId={4096} style={{ width: 24, height: 24 }} />',
};

const CSS = `body { background: white; }
.card { width: 40px; height: 40px; }
.both { background: black; }
.light { background: white; }
.dark { background: black; }
.both-page { background: white; }
.page-color { color: white; }
.not-light { display: none; }
@keyframes blink { 50%, 54% { opacity: 1; } 49%, 55% { opacity: 0; } }
.blink { opacity: 0; animation: blink 100ms; }
.cover { position: absolute; inset: 0; background: white; }
@keyframes enter { from { opacity: 0; } }
@keyframes leave { to { opacity: 0; } }
.enter { animation: enter 300ms; }
.leave { opacity: 0; animation: leave 300ms; }
@media (prefers-color-scheme: dark) {
  body, .both, .both-page, .cover { background: black; }
  .both { background: white; }
  .page-color { color: black; }
  .not-light { display: flex; }
  .not-dark { display: none; }
  .unseen-dark { visibility: hidden; }
}`;

for (const [renderer, suffix, before, after] of [
  ['react', 'tsx', 'return ', ';'],
  ['octane', 'tsrx', '', ''],
] as const) {
  const component = (name: string, body: string, setup = '') =>
    `export function ${name}() ${renderer === 'react' ? '' : '@'}{\n  ${setup && `${setup}\n  `}${before}${body}${after}\n}`;
  const allow = (root: string) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({
        targets: ['ios', 'android'],
        allowEmptyFirstScreen: true,
        ...(renderer === 'octane' && { compiler: { strong: true } }),
      })};`,
    );

  test.for([
    ['shows nothing is refused, in light and in dark mode', Object.entries(EMPTY)],
    [
      'shows something or could, passes',
      Object.entries({ ...VISIBLE, ...NOT_CERTAIN }).map(([name, body]) => [name, none(body, '')]),
    ],
  ] as [string, [string, ReturnType<typeof none>][]][])(`${renderer}: a first screen that %s`, ([, cases], t) => {
    const { root, build, source } = app(t, renderer);
    for (const name of [`@bake-native/${renderer}-router`, '@bake-native/screens'])
      symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
    writeFileSync(join(root, 'src/styles.css'), CSS);
    const screens = [
      // The first one is the default screen.
      { name: 'the default screen', ...none('<View />') },
      ...cases.map(([name, screen]) => ({ name, ...screen })),
      { name: 'bake: false', ...none('<View />', '', ', bake: false') },
    ];
    const path = (i: number) => `/screen-${i}`;
    const code = `import { useState } from '${renderer}';
import { Chart, CustomView, Image, List, Switch, Text, TextInput, View, WebView } from '@bake-native/${renderer}';
import { Header, Host, TabBar } from '@bake-native/${renderer}/ui';
import { createRouter, route, RouterProvider } from '@bake-native/${renderer}-router';
import './styles.css';
${screens.map(({ body, setup }, i) => component(`Screen${i}`, body, setup)).join('\n')}
const router = createRouter([
${screens.map(({ options }, i) => `  route('${path(i)}', { component: Screen${i}${options} }),`).join('\n')}
]);
${component('App', '<RouterProvider router={router} />')}`;
    source(code);
    const result = build('ios');
    assert.ok(result.errors?.length, JSON.stringify(result));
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
      assert.match(error.message, /bake: false for this route in createRouter\(\).*allowEmptyFirstScreen: true/);
    }
    assert.deepEqual(found, Object.fromEntries(screens.filter((s) => s.modes).map((s) => [s.name, s.modes])));
  });

  test(`${renderer}: allowEmptyFirstScreen bakes the same empty first screen`, (t) => {
    const { root, build, source } = app(t, renderer);
    // One color over the whole screen shows as little as nothing.
    const cover = `<View style={{ position: 'absolute', inset: 0, backgroundColor: 'teal' }} />`;
    source(`import { View } from '@bake-native/${renderer}';\n${component('App', cover)}`);
    for (const target of ['ios', 'android']) {
      const [error, ...others] = build(target).errors;
      assert.deepEqual([error.id, others], ['first-screen-empty', []]);
      // This app cannot do without a baked first screen.
      assert.doesNotMatch(error.message, /bake: false/);
      assert.match(error.message, /set allowEmptyFirstScreen: true in bake\.config\.ts/);
    }
    allow(root);
    for (const target of ['ios', 'android']) firstFrame(build(target));
  });

  test(`${renderer}: a value that only the running app knows passes`, (t) => {
    const { root, build, source } = app(t, renderer);
    for (const name of [`@bake-native/${renderer}-router`, '@bake-native/screens'])
      symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
    const typed = renderer === 'react' ? '{ route }' : "{ route }: RouteProps<'/u/$id'>";
    source(`import { Text } from '@bake-native/${renderer}';
import { createRouter, route, RouterProvider, type RouteProps } from '@bake-native/${renderer}-router';
${component('Home', '<Text>Home</Text>')}
${component('User', '<Text>{route.params.id}</Text>').replace('User()', `User(${typed})`)}
const router = createRouter([route('/', { component: Home }), route('/u/$id', { component: User })]);
${component('App', '<RouterProvider router={router} />')}`);
    const result = build('ios');
    assert.ok(result.ok, JSON.stringify(result));
  });
}
