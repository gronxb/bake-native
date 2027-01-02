// What counts as visible on a baked first screen, one kind at a time (rule first-screen-empty).
// Each screen is one route of one app, so each renderer needs one build.
import assert from 'node:assert/strict';
import { chmodSync, symlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test, vi } from 'vitest';
import { nativeTool } from '../../packages/cli/dist/internal.js';
import { app, firstFrame, repo } from './renderer-app.ts';

const web = `source={{ uri: 'https://example.com' }}`;
const box = (style: string) => `<View style={{ width: 24, height: 24, ${style} }} />`;

const WHITE = `<View style={{ height: 2000, backgroundColor: 'white' }} />`;
const at = (style: string, inside = '') => `<View style={{ position: 'absolute', ${style} }}>${inside}</View>`;
const RED = "backgroundColor: 'red'";
const FULL = 'top: 0, left: 0, right: 0, bottom: 0';
const LONG = 'Hello hello hello hello hello';
const COVER = `<View className="cover" />`;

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
  'an SVG that uses a shape':
    '<svg width="24" height="24"><defs><circle id="dot" cx="12" cy="12" r="6" /></defs><use href="#dot" /></svg>',
  'an SVG without a shape in a red box': `<svg width="24" height="24" style={{ ${RED} }}><g /></svg>`,
  'a box that a condition can show': '<View className="boxed"><Text>Loading</Text></View>',
  'a chart': '<Chart points={[0, 0, 24, 24]} style={{ width: 24, height: 24 }} />',
  'a video': '<CustomView customTypeId={2} style={{ width: 24, height: 24 }} />',
  'a native view': `<WebView ${web} style={{ height: 200 }} />`,
  'a native view that sizes itself': '<CustomView customTypeId={4096} />',
  'a header with a title': '<Header title="Home" />',
  'a header with an item': '<Header title="" rightItems={[{ id: "add", title: "Add" }]} />',
  'a header with a hidden item': '<Header title="Home" rightItems={[{ id: "a", title: "A", hidden: true }]} />',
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
  // Only some devices show these.
  'text only for touch': '<Text className="off touch">Loading</Text>',
  'text only for a mouse': '<Text className="off mouse">Loading</Text>',
  'text only for a wide window': '<Text className="off wide">Loading</Text>',
  'text only for a small window': '<Text className="off small">Loading</Text>',
  'text only for a phone on its side': '<Text className="off side">Loading</Text>',
  'text only in dark mode': '<Text className="off night">Loading</Text>',
  'text only in a dark wide window': '<Text className="off night-wide">Loading</Text>',
  'text that a condition can hide': '<Text className="not-light">Loading</Text>',
  'text that one condition shows and another one hides': '<Text className="off wide hidden-by-touch">Loading</Text>',
  'text in a layer that a condition shows': '<Text className="in-layer">Loading</Text>',
  'text with an opacity that a condition changes': "<Text style={{ opacity: 'var(--changing)' }}>Loading</Text>",
  'a box of the width of the safe area': `<View style={{ width: 'env(safe-area-inset-left)', height: 90, ${RED} }} />`,
  'a box that only a wider window reaches': at(`top: 40, left: 'calc(100vw - 500px)', width: 40, height: 40, ${RED}`),
  'a box at 900 px': at(`top: 40, left: 900, width: 90, height: 40, ${RED}`),
  'a page as large as one phone': `<View style={{ width: 800, height: 852, ${RED} }} />`,
  'a box that moves into the screen from right to left': `<View style={{ width: 100, height: 40, marginLeft: -100, ${RED} }} />`,
  // The build does not know what lies over what.
  'text in a positioned box before a white box': `<View>${at('top: 0', '<Text>Hello</Text>')}${WHITE}</View>`,
  'text in a faint box before a white box': `<View><View style={{ opacity: 0.9, height: 20, marginBottom: -20 }}><Text>Hello</Text></View>${WHITE}</View>`,
  'text under a cover': `<View><Text>Loading</Text>${COVER}</View>`,
  'a border of the page color on a red box': `<View>${at("top: 99, left: 99, width: 90, height: 90, border: '4px solid white'")}<View style={{ height: '100%', ${RED} }} /></View>`,
  'a red box in round corners': at(`${FULL}, borderRadius: 40, overflow: 'hidden'`, at(`${FULL}, ${RED}`)),
  'a red box in a clear border': at(
    `${FULL}, border: '20px solid transparent', overflow: 'hidden'`,
    at(`${FULL}, ${RED}`),
  ),
  'a text shadow outside of a cover': `<View><Text style={{ textShadow: '0 200px 0 red' }}>Hello</Text>${at("top: 0, left: 0, width: '100%', height: 100, backgroundColor: 'white'")}</View>`,
  'letters that stick out of a cover': `<View><Text style={{ fontSize: 120, lineHeight: '120px' }}>gjpqy</Text>${at("top: 0, left: 0, width: '100%', height: 120, backgroundColor: 'white'")}</View>`,
  'one color over the whole screen': at(`${FULL}, ${RED}`),
  'a box outside the screen': at(`left: -900, width: 24, height: 24, ${RED}`),
  'text scaled to nothing': "<View style={{ transform: 'scale(0)' }}><Text>Loading</Text></View>",
  'a native view of size 0': `<WebView ${web} style={{ width: 0, height: 0 }} />`,
};

/** More that shows something, or could. */
const COULD_SHOW = {
  // What a text draws besides its letters.
  'the background of clear text in a text': `<Text><Text style={{ ${RED}, color: 'transparent' }}>Hi</Text></Text>`,
  'the background of blanks in a text': `<Text><Text style={{ ${RED} }}>{'\\u00a0\\u00a0'}</Text></Text>`,
  // The ellipsis has the color of the text around.
  'clear text that is cut off in a text': `<Text numberOfLines={1} style={{ width: 60 }}><Text style={{ color: 'transparent' }}>${LONG}</Text></Text>`,
  'hidden text that is cut off in a text': `<Text numberOfLines={2} style={{ width: 60 }}><Text className="unseen">${LONG}</Text></Text>`,
  'text with opacity 0 that an ellipsis cuts off in a text': `<Text style={{ width: 60, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}><Text style={{ opacity: 0 }}>${LONG}</Text></Text>`,
  'a line under blanks': `<Text style={{ textDecoration: 'underline' }}>{'\\u00a0\\u00a0'}</Text>`,
  'an SVG with a background image': `<svg width="24" height="24" style={{ backgroundImage: 'linear-gradient(red, blue)' }}><g /></svg>`,
  'an SVG shape without a fill': '<svg width="24" height="24"><circle cx="12" cy="12" r="6" fill="none" /></svg>',
  'generated text': '<View className="generated" />',
  'generated text that is displayed in a condition': '<View className="generated-wide" />',
  'the border of blanks': `<Text style={{ border: '1px solid red' }}>{'\\u00a0'}</Text>`,
  'the shadow of blanks': `<Text style={{ textShadow: '0 0 9px red' }}>{'\\u00a0'}</Text>`,
  'text with an opacity from a variable that a box changes': `<View style={{ '--zero': 1 }}><Text style={{ opacity: 'var(--zero)' }}>Loading</Text></View>`,
  'text that a transition brings in': "<Text style={{ opacity: 0, transition: 'opacity 300ms' }}>Loading</Text>",
  'text in a box that a transition brings in':
    "<View style={{ opacity: 0, transition: 'opacity 300ms' }}><Text>Loading</Text></View>",
  'text that fades in only where motion is welcome': '<Text className="clear fade">Loading</Text>',
  'text in a box that fades in only where motion is welcome':
    '<View className="clear fade"><Text>Loading</Text></View>',
  'hidden text that fades in only where motion is welcome': '<Text className="unseen fade">Loading</Text>',
  'text with a transition only where motion is welcome': '<Text className="clear move">Loading</Text>',
  'text with an animation that a condition names': '<Text className="clear named">Loading</Text>',
  'text in a box that gets a width in a condition': '<View className="narrow"><Text>Loading</Text></View>',
  'text that gets its size in a condition': '<Text className="tiny">Loading</Text>',
  'text with an animation that a condition describes': '<Text className="clear described">Loading</Text>',
  'text under a hidden box that a condition shows and moves':
    '<View className="off clear show-fade"><Text>Loading</Text></View>',
  'visible text in a hidden box that fades in in a condition':
    '<View className="clear fade"><Text style={{ visibility: \'visible\' }}>Loading</Text></View>',
  'clear text that a condition animates': '<Text className="clear transparent fade">Loading</Text>',
  'generated text that a condition animates': '<View className="generated-later" />',
  'text whose animation gets its name in a condition': '<Text className="clear half">Loading</Text>',
  'text with an animation that a condition resets': '<Text className="clear back">Loading</Text>',
  // A color that is not the same everywhere.
  'an outline without a color': box("outline: '1px solid'"),
  'an outline in the color of the text': box("outline: '1px solid currentcolor'"),
  'a border without a color': box("border: '1px solid'"),
  'a box in a system color': '<View className="card schemes canvas" />',
  'a box in a system color with a scheme in a condition': '<View className="card night-scheme canvas" />',
  'a box in a mix with a system color': '<View className="card schemes mixed" />',
  'a red box that a condition can hide, around a white one': `<View className="fades" style={{ padding: 9, ${RED} }}><View className="card both-page" /></View>`,
  'a white box that a feature makes red': '<View className="card both-page feature" />',
  'a white box in both schemes': '<View className="card schemes either" />',
  'a border as wide as a font that a condition gives': '<View className="wide-letters" />',
  'a background from a variable with a comment in it': `<View className="card" style={{ background: 'var(/**/--red)' }} />`,
  'a blank that is no white space in HTML': "<Text>{'\\u1680\\u1680'}</Text>",
  'a border as wide as a font that the window gives': '<View className="wide-letters by-window" />',
  'a white box with a color for a mouse': '<View className="card states" />',
  'a white box with a color in a group that is used':
    '<View className="group"><View className="card in-group" /></View>',
  'generated text of a box that is used': '<View className="card generated-state" />',
  'a box in the color of the page that a condition changes': '<View className="card light" />',
  'an image': '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 24, height: 24 }} />',
  'an image without a size': '<Image source={{ uri: "https://example.com/a.png" }} />',
  'an image with only a width': '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: 24 }} />',
  'an image as high as a box without a height':
    '<Image source={{ uri: "https://example.com/a.png" }} style={{ width: "100%", height: "100%" }} />',
  'a header without a title': '<Header title="" />',
  // They are above the page or in a bar of the system, so a box around them does not hide them.
  'a modal in a clear box': '<View style={{ opacity: 0 }}><Modal visible><Text>Hello</Text></Modal></View>',
  'an overlay in a hidden box':
    "<View style={{ visibility: 'hidden' }}><View><Overlay visible><Text>Hello</Text></Overlay></View></View>",
  'a header in a clear box': '<View style={{ opacity: 0 }}><Header title="Home" /></View>',
  'SwiftUI in a clear box': '<View style={{ opacity: 0 }}><Host><Text>Inside SwiftUI</Text></Host></View>',
  // Blanks that do not fit end with an ellipsis.
  'blanks in one line': "<Text numberOfLines={1} style={{ width: 40 }}>{'\\u00a0'.repeat(60)}</Text>",
  'blanks in a box that cuts them off':
    "<Text style={{ width: 40, overflow: 'hidden', textOverflow: 'ellipsis' }}>{'\\u00a0'.repeat(60)}</Text>",
};

const none = (body: string, setup = '', options = '') => ({ body, setup, options });

/** Each of these certainly shows nothing, whatever the device. */
const EMPTY = {
  nothing: none('<View />'),
  'empty text': none("<Text>{''}</Text>"),
  'blank text': none("<Text>{' '}</Text>"),
  'a no-break space': none("<Text>{'\\u00a0 \\u00a0'}</Text>"),
  'text with an opacity from a variable with one value': none(
    "<Text style={{ opacity: 'var(--zero)' }}>Loading</Text>",
  ),
  'generated text that nothing shows': none('<View className="generated hide-generated" />'),
  'transparent text': none("<Text style={{ color: 'transparent' }}>Loading</Text>"),
  'text with opacity 0': none('<Text style={{ opacity: 0 }}>Loading</Text>'),
  'text with visibility: hidden': none("<Text style={{ visibility: 'hidden' }}>Loading</Text>"),
  'text that is not displayed': none("<Text style={{ display: 'none' }}>Loading</Text>"),
  'text that a class hides': none('<Text className="off">Loading</Text>'),
  'text that a condition hides in one more way': none('<Text className="off hidden-by-touch">Loading</Text>'),
  'text that only a web page shows': none('<Text className="off web">Loading</Text>'),
  'text that is still empty': none(
    "<Text onPress={() => setText('Loaded')}>{text}</Text>",
    "const [text, setText] = useState('');",
  ),
  'a list of no items': none(
    '<List data={items} estimatedItemHeight={40} renderItem={() => <Text>Row</Text>} style={{ flex: 1 }} />',
    'const items: string[] = [];',
  ),
  'a container of an empty fallback': none(
    "<View style={{ flex: 1, padding: 16 }}><View style={{ flex: 1, backgroundColor: 'transparent' }} /></View>",
  ),
  'a box whose space follows the device': none('<View className="padded" />'),
  'a white box on white': none(`<View className="card both-page" />`),
  'a white box that a condition can hide': none(
    '<View className="card both-page fades"><View className="card both-page" /></View>',
  ),
  // The engine has every feature that this rule asks for, so it always holds.
  'a red box that a feature hides': none(`<View className="featured-away" style={{ padding: 9, ${RED} }} />`),
  'a white page on white': none(at(`${FULL}, backgroundColor: 'white'`)),
  'an SVG without a shape': none('<svg width="24" height="24"><g /></svg>'),
  'an SVG with a shape in its definitions': none(
    '<svg width="24" height="24"><defs><circle id="dot" cx="12" cy="12" r="6" /></defs></svg>',
  ),
  'text in a box that a condition can show': none(
    '<View className="boxed"><Text style={{ opacity: 0 }}>Loading</Text></View>',
  ),
  'a canvas': none('<CustomView customTypeId={6} style={{ width: 24, height: 24 }} />'),
  'a modal in a box that is not displayed': none(
    "<View style={{ display: 'none' }}><Modal visible><Text>Hello</Text></Modal></View>",
  ),
  'blanks in one line of clear text': none(
    "<Text numberOfLines={1} style={{ width: 40, color: 'transparent' }}>{'\\u00a0'.repeat(60)}</Text>",
  ),
  'hidden text that is cut off in clear text': none(
    `<Text numberOfLines={1} style={{ width: 60, color: 'transparent' }}><Text className="unseen">${LONG}</Text></Text>`,
  ),
  'a native view that is not displayed': none(`<WebView ${web} style={{ height: 200, display: 'none' }} />`),
};

/** These show nothing either, but the build is not certain. It lets them pass. */
const NOT_CERTAIN = {
  'a white border on white': box("border: '1px solid white'"),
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

const CSS = `:root { --changing: 0; }
body { margin: 0; background: white; }
.card { width: 40px; height: 40px; }
.both { background: black; }
.light { background: white; }
.both-page { background: white; }
.page-color { color: white; }
@keyframes blink { 50%, 54% { opacity: 1; } 49%, 55% { opacity: 0; } }
.blink { opacity: 0; animation: blink 100ms; }
.boxed { opacity: 0; }
@media (min-width: 900px) { .card, .boxed { opacity: 1; } }
.cover { position: absolute; inset: 0; background: white; }
@keyframes enter { from { opacity: 0; } }
@keyframes leave { to { opacity: 0; } }
.enter { animation: enter 300ms; }
.leave { opacity: 0; animation: leave 300ms; }
@media (prefers-color-scheme: dark) {
  .both { background: white; }
  .light { background: black; }
  .not-light { display: none; }
  .night { display: flex; }
}
.off { display: none; }
.clear { opacity: 0; }
.unseen { visibility: hidden; }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
.transparent { color: transparent; }
.generated-later::before { content: 'Loading'; opacity: 0; }
.half { animation-duration: 1s; }
.schemes { color-scheme: light dark; }
.canvas { background: Canvas; }
.mixed { background: color-mix(in srgb, Canvas 50%, white); }
.either { background: light-dark(white, black); }
.wide-letters { width: 40px; height: 40px; font-size: 0; border: 1em solid red; }
.by-window { font-size: calc(10vw - 50px); }
.states:hover { background: red; }
.fades:hover { opacity: 0; }
@supports (display: grid) { .feature { background: red; } .featured-away { visibility: hidden; } }
@media (orientation: landscape) { .fades { visibility: hidden; } }
@media (prefers-color-scheme: dark) { .fades { display: none; } }
.group:active .in-group { background: red; }
.generated-state:focus-within::before { content: 'Loading'; }
:root { --red: red; --zero: 0; }
.generated-wide::after { content: 'Loading'; display: none; }
@media (min-width: 900px) { .generated-wide::after { display: block; } }
@media (min-width: 700px) {
  .show-fade { display: flex; animation: fade 1s both; }
  .generated-later::before { animation: fade 1s both; }
  .half { animation-name: fade; }
  .back { animation: revert-layer; }
  .wide-letters { font-size: 16px; }
}
@media (prefers-color-scheme: dark) { .night-scheme { color-scheme: dark; } }
.narrow { width: 0; overflow: hidden; }
.tiny { font-size: 0; }
@media (min-width: 600px) { .narrow { width: 100px; } .tiny { font-size: 16px; } }
.named { animation: var(--name) 1s forwards; }
.described { animation: described 1s forwards; }
@media (prefers-reduced-motion: no-preference) {
  .fade { animation: fade 1s forwards; }
  .move { transition: opacity 1s; }
  :root { --name: fade; }
  @keyframes described { to { opacity: 1; } }
}
@media (pointer: coarse) { .touch { display: flex; } .hidden-by-touch { opacity: 0; } }
@media (hover: hover) { .mouse { display: flex; } :root { --changing: 1; } }
@media (min-width: 1024px) { .wide { display: flex; } .padded { padding: 32px; } }
@media (max-width: 20em) { .small { display: flex; } }
@media (orientation: landscape) { .side { display: flex; } }
@media (min-width: 420px) and (prefers-color-scheme: dark) { .night-wide { display: flex; } }
@layer app { .in-layer { opacity: 0; @media (min-width: 420px) { opacity: 1; } } }
@supports not (-bake-native: true) { .web { display: flex; } }
.padded { padding: env(safe-area-inset-top) 2rem; }
.generated::before { content: 'Loading'; }
.hide-generated::before { display: none; }`;

/** With `KEEP_FIRST_SCREENS=1` (not on Windows), the test of `bake-css-lint` gets what the next build gives the tool. */
function keepInput(root: string, name: string) {
  const [tool, file, kept] = [nativeTool('bake-css-lint'), join(root, 'bake-css-lint'), join(root, 'kept')];
  writeFileSync(
    file,
    `#!/bin/sh\nif [ "$1" = --first-screens ]; then tee '${kept}' | '${tool}' "$@"; else exec '${tool}' "$@"; fi\n`,
  );
  chmodSync(file, 0o755);
  vi.stubEnv('BAKE_CSS_LINT', file);
  return () => {
    const fixtures = join(repo, 'native/rust/crates/bake-css-lint/tests/fixtures');
    const input = readFileSync(kept);
    const start = input.indexOf('\n') + 1;
    const [[size]] = JSON.parse(input.toString('utf8', 0, start));
    // Every case has the same stylesheet.
    writeFileSync(join(fixtures, 'first-screens.css'), input.subarray(start, start + size));
    const screens = [input.subarray(0, start), input.subarray(start + size)];
    writeFileSync(join(fixtures, `${name}.first-screens`), Buffer.concat(screens));
  };
}

afterEach(() => vi.unstubAllEnvs());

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
    ['shows nothing is refused', Object.entries(EMPTY), true],
    ['shows something, passes', Object.entries(VISIBLE).map(([name, body]) => [name, none(body)]), false],
    [
      'could show something, passes',
      Object.entries({ ...COULD_SHOW, ...NOT_CERTAIN }).map(([name, body]) => [name, none(body)]),
      false,
    ],
  ] as [string, [string, ReturnType<typeof none>][], boolean][])(
    `${renderer}: a first screen that %s`,
    ([kind, cases, refused], t) => {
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
import { Chart, CustomView, Image, List, Modal, Overlay, Switch, Text, TextInput, View, WebView } from '@bake-native/${renderer}';
import { Header, Host, TabBar } from '@bake-native/${renderer}/ui';
import { createRouter, route, RouterProvider } from '@bake-native/${renderer}-router';
import './styles.css';
${screens.map(({ body, setup }, i) => component(`Screen${i}`, body, setup)).join('\n')}
const router = createRouter([
${screens.map(({ options }, i) => `  route('${path(i)}', { component: Screen${i}${options} }),`).join('\n')}
]);
${component('App', '<RouterProvider router={router} />')}`;
      source(code);
      const keep =
        process.env.KEEP_FIRST_SCREENS &&
        renderer === 'react' &&
        keepInput(root, refused ? 'empty' : /^\w+/.exec(kind)![0]);
      const result = build('ios');
      if (keep) keep();
      assert.ok(result.errors?.length, JSON.stringify(result));
      const line = code.slice(0, code.indexOf('export function App')).split('\n').length;
      const found: string[] = [];
      for (const error of result.errors) {
        assert.deepEqual(
          [error.id, error.file, error.line],
          ['first-screen-empty', `src/App.${suffix}`, line],
          error.message,
        );
        const [, name] = /^screen "([^"]+)": no visible first frame on ios:/.exec(error.message)!;
        found.push(screens.find((_, i) => path(i) === name)!.name);
        assert.match(error.message, /bake: false for this route in createRouter\(\).*allowEmptyFirstScreen: true/);
      }
      assert.deepEqual(found, ['the default screen', ...(refused ? cases.map(([name]) => name) : [])]);
    },
  );

  test.for(['ios', 'android'])(
    `${renderer}: allowEmptyFirstScreen bakes the same empty first screen on %s`,
    (target, t) => {
      const { root, build, source } = app(t, renderer);
      source(`import { View } from '@bake-native/${renderer}';\n${component('App', '<View />')}`);
      const [error, ...others] = build(target).errors;
      assert.deepEqual([error.id, others], ['first-screen-empty', []]);
      // This app cannot do without a baked first screen.
      assert.doesNotMatch(error.message, /bake: false/);
      assert.match(error.message, /set allowEmptyFirstScreen: true in bake\.config\.ts/);
      allow(root);
      firstFrame(build(target));
    },
  );

  // Nothing at all, and a fallback of nothing.
  const EMPTY_APPS = {
    react: ['return null;', 'return <Suspense fallback={null}><Wait /></Suspense>;'],
    octane: ['@if (false) { <View /> }', '@try { <Wait /> } @pending { @if (false) { <View /> } }'],
  }[renderer];
  test.for(EMPTY_APPS)(`${renderer}: an app of %s needs allowEmptyFirstScreen`, (body, t) => {
    const { root, build, source } = app(t, renderer);
    source(`import { ${renderer === 'react' ? 'Suspense, ' : ''}use } from '${renderer}';
import { Text, View } from '@bake-native/${renderer}';
const never = new Promise<string>(() => {});
function Wait() ${renderer === 'react' ? '{ return <Text>{use(never)}</Text>; }' : '@{ const text = use(never); <Text>{text}</Text> }'}
export function App() ${renderer === 'react' ? '' : '@'}{
  ${body}
}`);
    const result = build('ios');
    assert.deepEqual(
      result.errors.map(({ id }) => id),
      ['first-screen-empty'],
      JSON.stringify(result),
    );
    allow(root);
    firstFrame(build('ios'));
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
