// Deterministic test variants of the examples. Each variant is a copy of an example's
// project under tests/e2e/.out/parity5/variants/<name>/ with:
//   - the bundled test face (fonts/BakeParitySans-Regular.ttf, OFL) as the only font: an
//     @font-face on the web, registered by the test hosts on iOS / macOS (native skips
//     @font-face), and `font-family: "Bake Parity Sans"` on every element, no font synthesis
//   - animations, transitions and the caret off
//   - a frozen clock: setInterval never fires, Date.now() / new Date() are fixed, Math.random is
//     seeded (src/parity5-freeze.js, imported first by App.tsrx)
//   - per-variant source patches (which demo screen of examples/app is shown first); a patch
//     whose pattern is gone fails the build instead of silently testing something else
// A React app (`app: 'src/App.tsx'`) gets the same rules in its own entry and stylesheet
// (`styles`), with the project files its build reads (`project`) copied next to src.
// The same files feed every target, so web and native get exactly the same determinism rules.
// Mutations (the self-test's injected differences) are the only one-sided change: they are
// built into extra variants that only native targets load.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '../../..');
export const out = join(here, '../.out/parity5');
export const FONT_FAMILY = 'Bake Parity Sans';
export const FONT_FILE = join(here, 'fonts/BakeParitySans-Regular.ttf');

const NORROW_TAB = (id) => ({
  file: 'src/App.tsrx',
  find: "const DEFAULT_TAB = 'shop';",
  replace: `const DEFAULT_TAB = '${id}';`,
});
const DEMO = (id) => ({
  file: 'src/App.tsrx',
  find: "const DEFAULT_DEMO = 'starter';",
  replace: `const DEFAULT_DEMO = '${id}';`,
});

// The Controls demo prints what the native Platform module answers (OS version, a measured
// delay): platform code with a different value per host and run, and no line at all on the web.
// parity5 compares screens without platform code, so the line is off on every target.
const NO_NATIVE_HOST_LINE = {
  file: 'src/Controls.tsrx',
  find: 'if (!platform) return;',
  replace: 'return;',
};

// The inline formatting context screen (screens/Inline.tsrx) as a demo of examples/app,
// only in this variant (the gallery itself is unchanged).
const INLINE_SCREEN = [
  DEMO('inline'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Inline } from './Inline.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'inline': {\n        <Inline />\n      }\n      @case 'controls': {",
  },
];

// The flex / grid screen (screens/Layout.tsrx: baseline, order, grid areas, named lines).
const LAYOUT_SCREEN = [
  DEMO('layout'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Layout } from './Layout.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'layout': {\n        <Layout />\n      }\n      @case 'controls': {",
  },
];

// Stacking (screens/Stacking.tsrx: z-index, stacking contexts) and the top layer with anchor
// positioning (screens/Overlay.tsrx: popovers shown after the first render).
const STACKING_SCREEN = [
  DEMO('stacking'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Stacking } from './Stacking.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'stacking': {\n        <Stacking />\n      }\n      @case 'controls': {",
  },
];
const OVERLAY_SCREEN = [
  DEMO('overlay'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Overlay } from './Overlay.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'overlay': {\n        <Overlay />\n      }\n      @case 'controls': {",
  },
];

// The accessibility screen (screens/A11y.tsrx: labelled fields, tabs, toggle and
// disclosure buttons, a live region), for the a11y parity and UI Automation checks.
const A11Y_SCREEN = [
  DEMO('a11y'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { A11y } from './A11y.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'a11y': {\n        <A11y />\n      }\n      @case 'controls': {",
  },
];

// The CSS c1 screen (screens/CssC1.tsrx: truncation, line breaking, aspect-ratio,
// ::before / ::after, pointer-events), only in this variant.
const CSS_C1_SCREEN = [
  DEMO('cssc1'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { CssC1 } from './CssC1.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'cssc1': {\n        <CssC1 />\n      }\n      @case 'controls': {",
  },
];

// The CSS c1 paint screen (screens/CssC1Paint.tsrx: shadows, outlines, text shadows,
// radial / conic gradients, filters), only in this variant.
const CSS_C1_PAINT_SCREEN = [
  DEMO('cssc1paint'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { CssC1Paint } from './CssC1Paint.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'cssc1paint': {\n        <CssC1Paint />\n      }\n      @case 'controls': {",
  },
];
// The images screen (screens/Images.tsrx and its bundle assets in screens/images/).
const IMAGES_SCREEN = [
  DEMO('images'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Images } from './Images.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'images': {\n        <Images />\n      }\n      @case 'controls': {",
  },
];
// The <video> screen (screens/Video.tsrx: posters from screens/images/, no playback).
const VIDEO_SCREEN = [
  DEMO('video'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Video } from './Video.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'video': {\n        <Video />\n      }\n      @case 'controls': {",
  },
];
const IMAGE_FILES = Object.fromEntries(
  ['photo.png', 'photo.jpg', 'photo.webp', 'tall.gif', 'tile.png', 'badge.svg'].map((f) => [
    `src/images/${f}`,
    `screens/images/${f}`,
  ]),
);

// @font-face on every target (screens/FontFace.tsrx): the test faces of the bake-text
// font-face corpus (Inter 4.001 instances, OFL) declared in src/styles.css for web and native alike
// (`fontFaces`: appended after the determinism CSS, outside @supports), bundled by bake build into
// <bundle>/fonts and registered by the host before the first frame.
const FACE_DIR = '../../../native/rust/crates/bake-text/corpus/fonts/face';
const FONT_FACE_SCREEN = [
  DEMO('fontface'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { FontFace } from './FontFace.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'fontface': {\n        <FontFace />\n      }\n      @case 'controls': {",
  },
];
const FONT_FACE_CSS = `/* parity5 font-face: the same rules on web and native */
@font-face { font-family: "Bake Face"; src: url(./fonts/BakeFace-Regular.ttf) format("truetype"); font-weight: 400; }
@font-face { font-family: "Bake Face"; src: url(./fonts/BakeFace-Bold.ttf) format("truetype"); font-weight: 700; }
@font-face { font-family: "Bake Face Var"; src: url(./fonts/BakeFaceVar.woff2) format("woff2"); font-weight: 100 900; }
@font-face { font-family: "Bake Face Mixed"; src: url(./fonts/BakeFace-Regular.ttf); unicode-range: U+0-7F; }
@font-face { font-family: "Bake Face Mixed"; src: url(./fonts/BakeFace-Bold.ttf); unicode-range: U+30-39; }
@font-face { font-family: "Bake Face Solo"; src: url(./fonts/BakeFace-Regular.ttf) format("truetype"); font-weight: 400; font-style: normal; }
`;
// Android reads no WOFF2 (css-font-face-format): the same variable face as TrueType.
const FONT_FACE_TTF_CSS = FONT_FACE_CSS.replace(
  'url(./fonts/BakeFaceVar.woff2) format("woff2")',
  'url(./fonts/BakeFaceVar.ttf) format("truetype")',
);

// The right-to-left screen (screens/Rtl.tsrx): Hebrew and Arabic from the parity RTL faces
// (fonts/build_rtl.py, OFL), declared with @font-face for web and native alike and listed after
// Bake Parity Sans, so only Hebrew / Arabic letters fall back to them.
const RTL_SCREEN = [
  DEMO('rtl'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Rtl } from './Rtl.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'rtl': {\n        <Rtl />\n      }\n      @case 'controls': {",
  },
];
// The faces are registered like Bake Parity Sans: @font-face on the web, the bundle's fonts/ for
// the native hosts (`processFonts`). The Apple hosts' @font-face path applies neither
// -webkit-font-smoothing nor font-synthesis: none yet (a separate fix), so it is not used here.
const RTL_FONT_CSS = `/* parity5 rtl */
@supports not (-bake-native: true) {
  @font-face { font-family: "Bake Parity Hebrew"; src: url(./fonts/BakeParityHebrew-Regular.ttf) format("truetype"); font-weight: 1 1000; }
  @font-face { font-family: "Bake Parity Arabic"; src: url(./fonts/BakeParityArabic-Regular.ttf) format("truetype"); font-weight: 1 1000; }
}
.rtl-demo { gap: 10px; }
.rtl-demo, .rtl-demo * { font-family: "Bake Parity Sans", "Bake Parity Hebrew", "Bake Parity Arabic" !important; }
`;

// A right-to-left document wider than the viewport (screens/RtlRoot.tsrx): `direction: rtl` on
// html makes the root scroller start at the page's right end.
const RTL_ROOT_SCREEN = [
  DEMO('rtl-root'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { RtlRoot } from './RtlRoot.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'rtl-root': {\n        <RtlRoot />\n      }\n      @case 'controls': {",
  },
];
const RTL_ROOT_CSS = `${RTL_FONT_CSS}html { direction: rtl; }
.rtl-root-demo { gap: 10px; }
.rtl-root-demo, .rtl-root-demo * { font-family: "Bake Parity Sans", "Bake Parity Hebrew" !important; }
`;

// The engine screen (screens/Engine.tsrx: button labels, class colors inside an <svg>).
const ENGINE_SCREEN = [
  DEMO('engine'),
  {
    file: 'src/App.tsrx',
    find: "import { Controls } from './Controls.tsrx';",
    replace: "import { Controls } from './Controls.tsrx';\nimport { Engine } from './Engine.tsrx';",
  },
  {
    file: 'src/App.tsrx',
    find: "      @case 'controls': {",
    replace: "      @case 'engine': {\n        <Engine />\n      }\n      @case 'controls': {",
  },
];

/** name → example dir + patches. `platformUI`: parts drawn by the platform, not by CSS.
 *  `files`: extra sources (variant path → path under tests/e2e/parity5). */
// Tailwind's scanner applies no .gitignore rule inside a variant (the whole directory is ignored):
// what .gitignore keeps out of the example is named here, so the utilities come from the app's
// sources as in the example.
const REACT_SHADCN_SOURCES = '@source not "../node_modules";\n@source not "../dist";\n';
export const VARIANTS = {
  'app-starter': { dir: 'examples/app', patches: [] },
  'app-transit': { dir: 'examples/app', patches: [DEMO('transit')] },
  'app-todo': { dir: 'examples/app', patches: [DEMO('todo')] },
  'app-stats': { dir: 'examples/app', patches: [DEMO('stats')] },
  'app-controls': { dir: 'examples/app', patches: [DEMO('controls'), NO_NATIVE_HOST_LINE] },
  // The controls screen with its `<dialog>` sheet open from the first render: an a11y variant
  // (`a11yOnly`, A11Y_VARIANTS): the sheet's elements, presented in their own window / sheet,
  // with a range in them (Rating, 4). Built for web and Windows (the UI Automation test,
  // a11y/windows.e2e.ts); a11y-hosts.ts builds it itself for the other hosts. No pixel cell.
  'app-controls-sheet': {
    dir: 'examples/app',
    patches: [
      DEMO('controls'),
      NO_NATIVE_HOST_LINE,
      {
        file: 'src/Controls.tsrx',
        find: 'const [sheet, setSheet] = useState(false);',
        replace: 'const [sheet, setSheet] = useState(true);',
      },
    ],
    targets: ['web', 'windows'],
    a11yOnly: true,
  },
  'app-inline': { dir: 'examples/app', files: { 'src/Inline.tsrx': 'screens/Inline.tsrx' }, patches: INLINE_SCREEN },
  // Web and Windows only: the Windows host is the one that maps the semantic tree (UIA) today.
  'app-a11y': {
    dir: 'examples/app',
    files: { 'src/A11y.tsrx': 'screens/A11y.tsrx' },
    patches: A11Y_SCREEN,
    targets: ['web', 'windows'],
  },
  // `hitProbes`: pairs of overlapping elements (data-testid); parity5/hit.ts checks which one a
  // click at the middle of their overlap hits, against Chromium (paint order).
  'app-layout': {
    dir: 'examples/app',
    files: { 'src/Layout.tsrx': 'screens/Layout.tsrx' },
    patches: LAYOUT_SCREEN,
    hitProbes: [
      ['card-three', 'card-two'],
      ['card-two', 'card-one'],
      ['lay-menu', 'lay-sticky'],
      ['lay-pop', 'lay-after'],
      ['lay-badge', 'lay-row'],
    ],
  },
  // z-index and stacking contexts (every target), with hit probes (paint order = hit order).
  'app-stacking': {
    dir: 'examples/app',
    files: { 'src/Stacking.tsrx': 'screens/Stacking.tsrx' },
    patches: STACKING_SCREEN,
    hitProbes: [
      ['st-a', 'st-b'],
      ['st-c', 'st-b'],
      ['st-flow', 'st-neg'],
      ['st-menu', 'st-card'],
      ['st-in-op', 'st-cover'],
      ['st-in-z0', 'st-cover'],
      ['st-fade', 'st-next'],
      ['st-f1', 'st-f2'],
    ],
  },
  // The top layer and anchor positioning: popovers JS shows after the first render, so the
  // snapshot frame (closed) is not compared (`hydratedOnly`).
  'app-overlay': {
    dir: 'examples/app',
    files: { 'src/Overlay.tsrx': 'screens/Overlay.tsrx' },
    patches: OVERLAY_SCREEN,
    hydratedOnly: true,
  },
  // CSS c1 (every host applies the c1 fields and draws the Effects record).
  'css-c1': {
    dir: 'examples/app',
    files: { 'src/CssC1.tsrx': 'screens/CssC1.tsrx' },
    patches: CSS_C1_SCREEN,
    targets: ['web', 'ios', 'mac', 'windows', 'android'],
  },
  // Android: the app's bake.config.ts sets android.minSdk 31, so blur() / drop-shadow() build there.
  'css-c1-paint': {
    dir: 'examples/app',
    files: { 'src/CssC1Paint.tsrx': 'screens/CssC1Paint.tsrx', 'bake.config.ts': 'configs/min-sdk-31.config.ts' },
    patches: CSS_C1_PAINT_SCREEN,
    targets: ['web', 'ios', 'mac', 'windows', 'android'],
  },
  // The same screen at the default android.minSdk (29) without filter: blur() / drop-shadow()
  // (css-effects-host there: RenderEffect is API 31); those two tiles keep their box, unfiltered.
  'css-c1-paint-android': {
    dir: 'examples/app',
    files: { 'src/CssC1Paint.tsrx': 'screens/CssC1Paint.tsrx' },
    targets: ['web', 'android'],
    patches: [
      ...CSS_C1_PAINT_SCREEN,
      { file: 'src/CssC1Paint.tsrx', find: '.p-blur { filter: blur(3px); }', replace: '.p-blur { }' },
      { file: 'src/CssC1Paint.tsrx', find: 'filter: drop-shadow(4px 4px 4px rgba(0, 0, 0, 0.5)); }', replace: '}' },
    ],
  },
  // Every target.
  images: {
    dir: 'examples/app',
    files: { 'src/Images.tsrx': 'screens/Images.tsrx', ...IMAGE_FILES },
    patches: IMAGES_SCREEN,
  },
  // The poster frame of <video> on every target (the player never starts: no src).
  video: {
    dir: 'examples/app',
    files: { 'src/Video.tsrx': 'screens/Video.tsrx', ...IMAGE_FILES },
    patches: VIDEO_SCREEN,
  },
  // @font-face on web, Windows, macOS and iOS (the variable face as WOFF2).
  'font-face': {
    dir: 'examples/app',
    patches: FONT_FACE_SCREEN,
    targets: ['web', 'windows', 'mac', 'ios'],
    css: FONT_FACE_CSS,
    // The faces' own family names (what Chromium reports) and the CSS names (native).
    fonts: ['Bake Face', 'Bake Face Var', 'Bake Face Mixed', 'Bake Face Solo'],
    files: {
      'src/FontFace.tsrx': 'screens/FontFace.tsrx',
      'src/fonts/BakeFace-Regular.ttf': `${FACE_DIR}/BakeFace-Regular.ttf`,
      'src/fonts/BakeFace-Bold.ttf': `${FACE_DIR}/BakeFace-Bold.ttf`,
      'src/fonts/BakeFaceVar.woff2': `${FACE_DIR}/BakeFaceVar.woff2`,
    },
  },
  'app-engine': { dir: 'examples/app', files: { 'src/Engine.tsrx': 'screens/Engine.tsrx' }, patches: ENGINE_SCREEN },
  // Right to left on the targets whose text backend shapes rtl paragraphs (bake-css
  // RTL_PENDING_TARGETS: Windows follows).
  'app-rtl': {
    dir: 'examples/app',
    patches: RTL_SCREEN,
    targets: ['web', 'mac', 'ios', 'android'],
    css: RTL_FONT_CSS,
    fonts: ['Bake Parity Hebrew', 'Bake Parity Arabic'],
    processFonts: ['fonts/BakeParityHebrew-Regular.ttf', 'fonts/BakeParityArabic-Regular.ttf'],
    files: {
      'src/Rtl.tsrx': 'screens/Rtl.tsrx',
      'src/fonts/BakeParityHebrew-Regular.ttf': 'fonts/BakeParityHebrew-Regular.ttf',
      'src/fonts/BakeParityArabic-Regular.ttf': 'fonts/BakeParityArabic-Regular.ttf',
    },
  },
  // The page of a right-to-left document overflows the viewport: the root scroller starts at
  // its right end.
  'app-rtl-root': {
    dir: 'examples/app',
    patches: RTL_ROOT_SCREEN,
    targets: ['web', 'mac', 'ios', 'android'],
    css: RTL_ROOT_CSS,
    fonts: ['Bake Parity Hebrew'],
    processFonts: ['fonts/BakeParityHebrew-Regular.ttf'],
    files: {
      'src/RtlRoot.tsrx': 'screens/RtlRoot.tsrx',
      'src/fonts/BakeParityHebrew-Regular.ttf': 'fonts/BakeParityHebrew-Regular.ttf',
      'src/fonts/BakeParityArabic-Regular.ttf': 'fonts/BakeParityArabic-Regular.ttf',
    },
  },
  // The same screen on Android, the variable face as TrueType.
  'font-face-ttf': {
    dir: 'examples/app',
    patches: FONT_FACE_SCREEN,
    targets: ['web', 'android'],
    css: FONT_FACE_TTF_CSS,
    fonts: ['Bake Face', 'Bake Face Var', 'Bake Face Mixed', 'Bake Face Solo'],
    files: {
      'src/FontFace.tsrx': 'screens/FontFace.tsrx',
      'src/fonts/BakeFace-Regular.ttf': `${FACE_DIR}/BakeFace-Regular.ttf`,
      'src/fonts/BakeFace-Bold.ttf': `${FACE_DIR}/BakeFace-Bold.ttf`,
      'src/fonts/BakeFaceVar.ttf': `${FACE_DIR}/BakeFaceVar.ttf`,
    },
  },
  navigation: { dir: 'examples/navigation', patches: [], platformUI: 'header' },
  // The native tab bar (TabBar) under the header: the page between the bars.
  tabs: { dir: 'examples/tabs', patches: [], platformUI: 'tabBar', targets: ['web', 'ios', 'mac', 'android'] },
  // @bake-native/octane/ui (the Universal components): web and Windows draw them with the same CSS, so the
  // whole page is compared, the CSS tab bar included; the header is the native bar on Windows.
  // iOS, macOS and Android follow when their hosts take the Universal tree.
  ui: { dir: 'examples/ui', patches: [], platformUI: 'header', targets: ['web', 'windows'] },
  'ui-about': {
    dir: 'examples/ui',
    patches: [
      { file: 'src/App.tsrx', find: "const DEFAULT_TAB = 'controls';", replace: "const DEFAULT_TAB = 'about';" },
    ],
    platformUI: 'header',
    targets: ['web', 'windows'],
  },
  'swift-ui': { dir: 'examples/swift-ui', patches: [], platformUI: 'swiftUI' },
  // The SwiftUI sheet open at launch: its BakeView (CSS inside SwiftUI) is on screen, so the
  // BakeView content check (compare.ts platformContent) runs on a real screen.
  'swift-ui-sheet': {
    dir: 'examples/swift-ui',
    platformUI: 'swiftUI',
    patches: [
      {
        file: 'src/App.tsrx',
        find: 'const [sheet, setSheet] = useState(false);',
        replace: 'const [sheet, setSheet] = useState(true);',
      },
    ],
  },
  // The promo app (examples/norrow): each tab as the first screen. Its refresh and live delivery
  // start on a tap only, so every tab is still; the header is the system navigation bar.
  // Real-app states: Shop and Browse are compared again after the page scrolled (Browse's
  // List renders other rows for the new window); Orders while a delivery is tracked and the
  // courier's signal is lost (the initial signal values a running delivery has at that tick).
  'norrow-shop': { dir: 'examples/norrow', patches: [], platformUI: 'header', innerScroll: { root: [0, 360] } },
  'norrow-browse': {
    dir: 'examples/norrow',
    patches: [NORROW_TAB('browse')],
    platformUI: 'header',
    innerScroll: { root: [0, 900] },
  },
  'norrow-orders': { dir: 'examples/norrow', patches: [NORROW_TAB('orders')], platformUI: 'header' },
  'norrow-orders-lost': {
    dir: 'examples/norrow',
    platformUI: 'header',
    patches: [
      NORROW_TAB('orders'),
      {
        file: 'src/store.tsrx',
        find: "signal$('idle', { key: 'norrow:track' })",
        replace: "signal$('lost', { key: 'norrow:track' })",
      },
      {
        file: 'src/store.tsrx',
        find: "signal$('', { key: 'norrow:lastSeen' })",
        replace: "signal$('Last seen 20 s ago', { key: 'norrow:lastSeen' })",
      },
    ],
  },
  // The market app (examples/showcase): the list after the page scrolled 1,200 px (List
  // rebinds its rows), the Losers filter, and the Motion tab (gradient cards; animations are off).
  // shadcn/ui (app-owned @octanejs/shadcn components, Tailwind v4 output lowered by tailwind.ts).
  // `nodeModules`: the variant resolves the example's own dependencies (@octanejs/shadcn/cn,
  // class-variance-authority) through a link to its node_modules.
  shadcn: { dir: 'examples/shadcn', patches: [], nodeModules: true },
  'shadcn-account': {
    dir: 'examples/shadcn',
    nodeModules: true,
    patches: [{ file: 'src/App.tsrx', find: "useState('notifications')", replace: "useState('account')" }],
  },
  // Its overlays open after the first render (popovers in the top layer): the account menu
  // anchored to the avatar, and the invite dialog over its backdrop.
  'shadcn-menu': {
    dir: 'examples/shadcn',
    nodeModules: true,
    hydratedOnly: true,
    patches: [
      {
        file: 'src/App.tsrx',
        find: 'const [popup, setPopup] = useState(null);',
        replace: "const [popup, setPopup] = useState({ kind: 'account' });",
      },
    ],
  },
  'shadcn-dialog': {
    dir: 'examples/shadcn',
    nodeModules: true,
    hydratedOnly: true,
    patches: [
      {
        file: 'src/App.tsrx',
        find: "const [overlay, setOverlay] = useState('');",
        replace: "const [overlay, setOverlay] = useState('invite');",
      },
    ],
  },
  // Orbit initializes its GPU device after hydration. Compare the arena before and after a hit.
  webgpu: {
    dir: 'examples/webgpu',
    project: ['bake.config.ts', 'bake-modules.json'],
    app: 'src/App.tsx',
    styles: 'src/style.css',
    nodeModules: true,
    hydratedOnly: true,
    patches: [{ file: 'src/frames.ts', find: 'const running = active(p);', replace: 'const running = false;' }],
    actionStates: [{ suffix: 'first-hit', actions: [{ tap: 'fire' }] }],
  },
  // shadcn/ui's own React components (examples/react-shadcn: the CLI's files, on Radix and the
  // app's stand-ins, Tailwind v4 through the app's PostCSS and `bake build`'s lowering). The first
  // screen: the settings card with the dialog closed and the index of components.
  'react-shadcn': {
    dir: 'examples/react-shadcn',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    css: REACT_SHADCN_SOURCES,
    project: ['bake.config.ts', 'postcss.config.ts', 'licenses/react-remove-scroll-bar.txt'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/demos/dropdown-menu.tsx',
        find: '<DropdownMenuShortcut>⇧⌘P</DropdownMenuShortcut>',
        replace: '<DropdownMenuShortcut>Shift+P</DropdownMenuShortcut>',
      },
      {
        file: 'src/demos/dropdown-menu.tsx',
        find: '<DropdownMenuShortcut>⌘B</DropdownMenuShortcut>',
        replace: '<DropdownMenuShortcut>Ctrl+B</DropdownMenuShortcut>',
      },
    ],
    actionStates: [
      { suffix: 'dialog-open', actions: [{ tap: 'text:Edit summary' }] },
      { suffix: 'popover-open', actions: [{ tap: 'text:Popover' }, { tap: 'text:Open popover' }] },
      { suffix: 'select-open', actions: [{ tap: 'text:Select' }, { tap: 'fruit-trigger' }] },
      { suffix: 'dropdown-open', actions: [{ tap: 'text:Dropdown Menu' }, { tap: 'text:Open menu' }] },
      { suffix: 'tabs-password', actions: [{ tap: 'text:Tabs' }, { tap: 'text:Password' }] },
      {
        suffix: 'accordion-returns',
        actions: [{ tap: 'text:Accordion' }, { tap: 'text:What is your return policy?' }],
      },
    ],
  },
  // React Native drop-in migration example (examples/rn-migration): Platform.OS is fixed to a
  // constant string in the variant so the title text is deterministic across every target.
  // `hydratedOnly`: App.tsx interpolates runtime `Dimensions.get('window').width` ("{width}dp")
  // and branches `width > 600 && styles.headerWide` in JS, so a single static baked frame at the
  // build-time viewport (800/393) cannot match all three runtime window widths (390/820/1280).
  'rn-migration': {
    dir: 'examples/rn-migration',
    app: 'src/App.tsx',
    project: ['bake.config.ts'],
    hydratedOnly: true,
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/App.tsx',
        find: 'RN Drop-in Markets ({Platform.OS})',
        replace: 'RN Drop-in Markets (parity)',
      },
    ],
  },
  // Dedicated RN parity corner-case suite (View/Text defaults, flex, nested Text inheritance,
  // numberOfLines, spacing shorthands, hairlineWidth, aspectRatio, borderRadius+overflow:hidden,
  // shadow/elevation, ScrollView, List, Modal, SafeAreaView, unstyled nested Views without
  // view flattening).
  'rn-parity-suite': {
    dir: 'tests/rn-parity-suite/app',
    app: 'src/App.tsx',
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [],
    actionStates: [{ suffix: 'modal-open', actions: [{ tap: 'rn-modal-trigger' }] }],
  },
  // Track C2.1: codex-relay Pairing & ConnectionBanner screen (1:1 upstream source port).
  'codex-relay-pair': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/pair", params: {} },',
      },
    ],
  },
  // Track C2.2 + C2.3: codex-relay Main Chat Shell, Timeline, Composer, Control Rail & Sheets
  'codex-relay-chat': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [],
  },
  // Track C2.5: codex-relay Settings screen
  'codex-relay-settings': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/settings", params: {} },',
      },
    ],
  },
  // Track C2.6: codex-relay Workspace Preview Surface
  'codex-relay-preview': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/preview", params: {} },',
      },
      {
        file: 'src/app/(drawer)/preview.tsx',
        find: 'if (!import.meta.env.DEV) {',
        replace: 'if (false) {',
      },
    ],
  },
  // Track C2.7: codex-relay Fullscreen Workspace File Editor
  'codex-relay-editor': {
    dir: 'examples/codex-relay',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    project: ['bake.config.ts', 'postcss.config.ts', 'tsconfig.json', 'bake-modules.json', 'assets'],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
    patches: [
      {
        file: 'src/lib/app-router.tsx',
        find: 'initialRoute = { pathname: "/", params: {} },',
        replace: 'initialRoute = { pathname: "/workspace-file-editor", params: {} },',
      },
    ],
  },
  // The same React shadcn/ui app with its "Edit summary" Radix Dialog open (centered via
  // `top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2` over its `bg-black/10` scrim), compared
  // directly against Chromium in parity5.
  'react-shadcn-dialog': {
    dir: 'examples/react-shadcn',
    app: 'src/App.tsx',
    styles: 'src/index.css',
    nodeModules: true,
    hydratedOnly: true,
    css: REACT_SHADCN_SOURCES,
    project: ['bake.config.ts', 'postcss.config.ts', 'licenses/react-remove-scroll-bar.txt'],
    targets: ['web', 'ios', 'android'],
    patches: [{ file: 'src/App.tsx', find: '<Dialog>', replace: '<Dialog defaultOpen>' }],
  },
  // Broad shadcn/ui gallery pages compared directly against Chromium in parity5 (covering
  // overlays, forms, controls, navigation, tables, cards, badges/pills, and layout primitives).
  ...Object.fromEntries(
    [
      'accordion',
      'alert',
      'alert-dialog',
      'avatar',
      'badge',
      'breadcrumb',
      'button',
      'calendar',
      'card',
      'command',
      'drawer',
      'dropdown-menu',
      'form',
      'input',
      'pagination',
      'popover',
      'select',
      'sheet',
      'slider',
      'switch',
      'table',
      'tabs',
    ].map((id) => [
      `react-shadcn-${id}`,
      {
        dir: 'examples/react-shadcn',
        app: 'src/App.tsx',
        styles: 'src/index.css',
        nodeModules: true,
        css: REACT_SHADCN_SOURCES,
        project: ['bake.config.ts', 'postcss.config.ts', 'licenses/react-remove-scroll-bar.txt'],
        targets: ['web', 'ios', 'android'],
        patches: [
          {
            file: 'src/App.tsx',
            find: 'const [open, setOpen] = useState<string | null>(null);',
            replace: `const [open, setOpen] = useState<string | null>('${id}');`,
          },
        ],
      },
    ]),
  ),
  // Track B3.1: Category gallery canvases covering all 50 CLI-unmodified shadcn/ui components
  // across 3 deterministic screens (forms, data, overlays) on all 5 platforms.
  ...Object.fromEntries(
    (
      [
        [
          'react-shadcn-forms',
          'Forms',
          [
            'button',
            'button-group',
            'input',
            'input-otp',
            'textarea',
            'checkbox',
            'switch',
            'radio-group',
            'slider',
            'native-select',
            'form',
            'label',
            'toggle',
            'toggle-group',
          ],
          [],
        ],
        [
          'react-shadcn-data',
          'Data & Display',
          [
            'card',
            'badge',
            'alert',
            'avatar',
            'aspect-ratio',
            'breadcrumb',
            'empty',
            'item',
            'kbd',
            'pagination',
            'progress',
            'separator',
            'skeleton',
            'spinner',
            'table',
            'calendar',
            'carousel',
            'scroll-area',
            'resizable',
          ],
          [
            { file: 'src/demos/kbd.tsx', find: '<Kbd>⌘</Kbd>', replace: '<Kbd>Cmd</Kbd>' },
            { file: 'src/demos/kbd.tsx', find: '<Kbd>⇧</Kbd>', replace: '<Kbd>Shift</Kbd>' },
            { file: 'src/demos/kbd.tsx', find: '<Kbd>⌥</Kbd>', replace: '<Kbd>Alt</Kbd>' },
            { file: 'src/demos/kbd.tsx', find: '<Kbd>⌃</Kbd>', replace: '<Kbd>Ctrl</Kbd>' },
          ],
        ],
        [
          'react-shadcn-overlays',
          'Overlays & Navigation',
          [
            // Place Command above the fold so cmdk's initial scrollIntoView({ block: 'nearest' })
            // does not auto-scroll the page viewport on mount on phone viewports.
            'command',
            'accordion',
            'collapsible',
            'tabs',
            'dialog',
            'alert-dialog',
            'sheet',
            'drawer',
            'popover',
            'dropdown-menu',
            'context-menu',
            'menubar',
            'navigation-menu',
            'select',
            'tooltip',
            'hover-card',
            'sonner',
          ],
          [
            {
              file: 'src/demos/command.tsx',
              find: '<CommandShortcut>⌘P</CommandShortcut>',
              replace: '<CommandShortcut>Ctrl+P</CommandShortcut>',
            },
            {
              file: 'src/demos/command.tsx',
              find: '<CommandShortcut>⌘B</CommandShortcut>',
              replace: '<CommandShortcut>Ctrl+B</CommandShortcut>',
            },
            {
              file: 'src/demos/command.tsx',
              find: '<CommandShortcut>⌘S</CommandShortcut>',
              replace: '<CommandShortcut>Ctrl+S</CommandShortcut>',
            },
            {
              file: 'src/demos/context-menu.tsx',
              find: '<ContextMenuShortcut>⌘[</ContextMenuShortcut>',
              replace: '<ContextMenuShortcut>Alt+Left</ContextMenuShortcut>',
            },
            {
              file: 'src/demos/context-menu.tsx',
              find: '<ContextMenuShortcut>⌘]</ContextMenuShortcut>',
              replace: '<ContextMenuShortcut>Alt+Right</ContextMenuShortcut>',
            },
            {
              file: 'src/demos/context-menu.tsx',
              find: '<ContextMenuShortcut>⌘R</ContextMenuShortcut>',
              replace: '<ContextMenuShortcut>Ctrl+R</ContextMenuShortcut>',
            },
            {
              file: 'src/demos/dropdown-menu.tsx',
              find: '<DropdownMenuShortcut>⇧⌘P</DropdownMenuShortcut>',
              replace: '<DropdownMenuShortcut>Shift+P</DropdownMenuShortcut>',
            },
            {
              file: 'src/demos/dropdown-menu.tsx',
              find: '<DropdownMenuShortcut>⌘B</DropdownMenuShortcut>',
              replace: '<DropdownMenuShortcut>Ctrl+B</DropdownMenuShortcut>',
            },
            {
              file: 'src/demos/menubar.tsx',
              find: '<MenubarShortcut>⌘T</MenubarShortcut>',
              replace: '<MenubarShortcut>Ctrl+T</MenubarShortcut>',
            },
            {
              file: 'src/demos/menubar.tsx',
              find: '<MenubarShortcut>⌘N</MenubarShortcut>',
              replace: '<MenubarShortcut>Ctrl+N</MenubarShortcut>',
            },
            {
              file: 'src/demos/menubar.tsx',
              find: '<MenubarShortcut>⌘P</MenubarShortcut>',
              replace: '<MenubarShortcut>Ctrl+P</MenubarShortcut>',
            },
            {
              file: 'src/demos/menubar.tsx',
              find: '<MenubarShortcut>⌘R</MenubarShortcut>',
              replace: '<MenubarShortcut>Ctrl+R</MenubarShortcut>',
            },
          ],
        ],
      ] as const
    ).map(([name, heading, ids, extraPatches]) => [
      name,
      {
        dir: 'examples/react-shadcn',
        app: 'src/App.tsx',
        styles: 'src/index.css',
        nodeModules: true,
        css: REACT_SHADCN_SOURCES,
        project: ['bake.config.ts', 'postcss.config.ts', 'licenses/react-remove-scroll-bar.txt'],
        targets: ['web', 'ios', 'mac', 'android', 'windows'],
        patches: [
          ...extraPatches,
          {
            file: 'src/App.tsx',
            find: 'export default function App() {',
            replace: `const CATEGORY_IDS = ${JSON.stringify(ids)};\nexport default function App() {\n  return (\n    <TooltipProvider>\n      <main className="mx-auto flex max-w-xl flex-col gap-6 px-6 py-8">\n        <h1 className="text-2xl font-semibold tracking-tight">${heading}</h1>\n        {CATEGORY_IDS.map((id) => {\n          const meta = COMPONENTS.find((c) => c.id === id);\n          return (\n            <section key={id} aria-label={meta?.title ?? id} className="flex flex-col gap-3 border-b pb-6">\n              <h2 className="text-lg font-medium">{meta?.title ?? id}</h2>\n              <Demo id={id} />\n            </section>\n          );\n        })}\n      </main>\n      <Toaster />\n    </TooltipProvider>\n  );\n}\nfunction _UnusedDefaultApp() {`,
          },
        ],
      },
    ]),
  ),
  // React View and Text with class rules over their defaults (tests/view-defaults): an absolute
  // View with a border, a row View, a Text with its own font size and white-space, each beside
  // the same class on a div or span; a View with aria-hidden is out of the accessibility tree.
  'react-view-defaults': {
    dir: 'tests/view-defaults/app',
    app: 'src/App.tsx',
    patches: [],
    targets: ['web', 'ios', 'mac', 'android', 'windows'],
  },
  showcase: { dir: 'examples/showcase', patches: [], innerScroll: { root: [0, 1200] } },
  'showcase-losers': {
    dir: 'examples/showcase',
    patches: [{ file: 'src/App.tsrx', find: "useState('all')", replace: "useState('down')" }],
  },
  'showcase-motion': {
    dir: 'examples/showcase',
    patches: [{ file: 'src/App.tsrx', find: "useState('markets')", replace: "useState('motion')" }],
  },
  // A mail app (tests/inbox): mostly text (a message list, a reading pane with mixed inline styles,
  // an ordered list, a <br>), two columns from 760 px; scrolled to the reading pane; and its
  // settings form (text field, textarea, select, radios, checkboxes).
  inbox: { dir: 'tests/inbox', patches: [], innerScroll: { root: [0, 700] } },
  'inbox-settings': {
    dir: 'tests/inbox',
    patches: [
      { file: 'src/App.tsrx', find: "const DEFAULT_VIEW = 'inbox';", replace: "const DEFAULT_VIEW = 'settings';" },
    ],
  },
  // Inner scroll containers: a list, a card strip and a nested panel, each its own
  // scroll view on every native target.
  // `innerScroll`: after the hydrated screen, these containers (data-testid → [x, y] CSS px) are
  // scrolled (native: as the user would; Chromium: scrollLeft / scrollTop) and the screen is
  // compared again (the `-scrolled` cells). The list's onScroll writes its scrollTop into the page.
  scroll: {
    dir: 'tests/scroll',
    patches: [],
    innerScroll: { list: [0, 60], strip: [60, 0], panel: [0, 60], tail: [0, 50] },
  },
  // The line box sits below the home-indicator inset, but its accents paint into the viewport.
  // After the jump the SVG sits above the navigation bar. Its shadow lands below the system
  // scroll-edge effect, within the region the parity runner compares against Chromium.
  'viewport-raster-ink': {
    oneCell: true,
    targets: ['ios', 'web'],
    patches: [],
    gen: {
      html: '<p class="accent" data-testid="accent">ÁÁ</p><section class="shadow" data-testid="shadow"><svg width="100" height="16" viewBox="0 0 100 16"><rect width="100" height="16" fill="#ff4400" /></svg></section>',
      css: `html, body, p { margin: 0; }
.case { position: relative; height: 3200px; background-color: white; }
.accent { position: absolute; top: calc(100vh + 50px); left: 16px; height: 10px; font-size: 180px; line-height: 10px; color: #aa0000; white-space: nowrap; }
.shadow { position: absolute; top: 1360px; left: 120px; width: 100px; height: 16px; filter: drop-shadow(0 300px 0 #0088ff); }
.shadow svg { display: block; }`,
    },
    innerScroll: { root: [0, 1600 + 1 / 3] },
  },
  // position: sticky / fixed: a sticky page bar and group headers, a sticky header and
  // footer in an inner list, a sticky label in a strip, a fixed footer. `root` in `innerScroll`
  // scrolls the page itself.
  sticky: { dir: 'tests/sticky', patches: [], innerScroll: { root: [0, 420], list: [0, 200], strip: [150, 0] } },
  // The 13 Chromium cases of bake-document/tests/sticky (cases.json), one variant each (`sticky-case-*`,
  // below): every scroll state of the case is its own cell (`scrollStates`), one size, light.
  ...stickyCases(),
  'rounded-full': {
    oneCell: true,
    patches: [],
    gen: {
      html: '<section class="rounded-full pill"></section><section class="rounded-full circle"></section>',
      css: `.case { display: flex; gap: 16px; padding: 16px; }
.rounded-full { border-radius: 3.40282e38px; width: 56px; height: 56px; background: #2563eb; }
.pill { width: 112px; border: 1px solid transparent; }`,
    },
  },
};

/**
 * Sticky / fixed test cases (tests/e2e/parity5/sticky-cases.json) as
 * apps: the case's elements in a 400 px wide `main` (Chromium's `#root` there), every element a
 * `data-testid` (`id` when it has one: the scroll keys, else n<index>) and a background. Each scroll
 * state after the first is a cell of its own (`root` scrolls the page, other keys the container
 * with that test id); the reference is Chromium at the device viewport, as for every variant.
 */
function stickyCases() {
  const data = JSON.parse(readFileSync(join(repo, 'tests/e2e/parity5/sticky-cases.json'), 'utf8'));
  const out = {};
  for (const c of data.cases) {
    const states = c.states.map((st) =>
      Object.fromEntries(Object.entries(st).map(([k, v]) => [k, typeof v === 'number' ? [0, v] : v])),
    );
    out[`sticky-case-${c.id.replaceAll('_', '-')}`] = {
      gen: {
        css: `${data.base.replace('#root', '.case')}
${c.css}`,
        html: c.html,
      },
      patches: [],
      oneCell: true,
      // The first state is scroll 0 (the plain cell).
      scrollStates: states.slice(1),
    };
  }
  return out;
}

/** The case's HTML as template markup: `class`, an `id` becomes the test id, n<i> otherwise. */
function caseMarkup(html) {
  let i = 0;
  return html.replace(/<div((?:\s+[a-z-]+="[^"]*")*)\s*>/g, (_, attrs) => {
    const id = /\sid="([^"]*)"/.exec(attrs)?.[1];
    const cls = /\sclass="([^"]*)"/.exec(attrs)?.[1];
    return `<div${cls ? ` class="${cls}"` : ''} data-testid="${id ?? `n${i++}`}">`;
  });
}

/** Scroll cells of variant `v`: `[{ suffix, innerScroll }]` (`scrollStates`, else `innerScroll`). */
export function scrollCells(v) {
  const d = VARIANTS[v];
  if (d?.scrollStates) return d.scrollStates.map((st, i) => ({ suffix: `scrolled${i + 1}`, innerScroll: st }));
  return d?.innerScroll ? [{ suffix: 'scrolled', innerScroll: d.innerScroll }] : [];
}

/** Stateful action cells of variant `v`: `[{ suffix, actions }]` (`actionStates`, else `actions`). */
export function actionCells(v) {
  const d = VARIANTS[v];
  if (d?.actionStates) return d.actionStates;
  return d?.actions ? [{ suffix: 'acted', actions: d.actions }] : [];
}

/** Whether variant `v` is built and compared on target `t` (no `targets`: every target). */
export const onTarget = (v, t) => !VARIANTS[v]?.targets || VARIANTS[v].targets.includes(t);

/** The self-test ("prove it"): three deliberate differences built into native only.
 *  Each must be reported at node level, then the clean run must not report them. */
export const MUTATIONS = {
  'app-starter+mutated': {
    base: 'app-starter',
    css: `
/* parity5 self-test: injected on native only */
.brand { padding-left: 1px !important; }                                    /* 1 px padding */
@media (prefers-color-scheme: dark) { .brand-note { color: #ff3b30 !important; } }  /* one dark colour */
.lede { max-width: 200px !important; }                                      /* one line break */
`,
    expect: [
      { what: '1 px padding', selector: '.brand', check: 'rect' },
      { what: 'dark colour', selector: '.brand-note', check: 'color', scheme: 'dark' },
      { what: 'line break', selector: '.lede', check: 'rect' },
    ],
  },
};

// Web-only rules sit in @supports not (-bake-native: true) (native skips @font-face and has no
// caret to hide in a snapshot). `font-synthesis: none` is for both sides: Windows and Android
// draw a synthetic bold for `auto` as Chromium does, so a one-sided rule compared fake bold with
// the regular face.
const DETERMINISM_CSS = (fontURL) => `/* parity5 determinism (tests/e2e/parity5/variants.ts) */
@supports not (-bake-native: true) {
  @font-face { font-family: "${FONT_FAMILY}"; src: url("${fontURL}") format("truetype"); font-weight: 1 1000; font-style: normal; }
  * { caret-color: transparent !important; }
}
* { font-family: "${FONT_FAMILY}" !important; font-synthesis: none !important; transition: none !important; animation: none !important; }
`;

const FREEZE_JS = `// parity5 frozen clock (tests/e2e/parity5/variants.ts): timers that tick never fire, time and
// randomness are fixed, so the post-hydration screen is the first commit's screen.
const T0 = Date.UTC(2026, 0, 15, 9, 41, 0);
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [T0])); }
  static now() { return T0; }
  toLocaleDateString() { return \`\${this.getUTCMonth() + 1}/\${this.getUTCDate()}/\${this.getUTCFullYear()}\`; }
}
globalThis.Date = FrozenDate;
let seed = 7;
Math.random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000);
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};
`;

function patch(root, p, name) {
  const f = join(root, p.file);
  const src = readFileSync(f, 'utf8');
  if (!src.includes(p.find))
    throw new Error(
      `parity5 variant ${name}: ${p.file} no longer contains ${JSON.stringify(p.find)}; update tests/e2e/parity5/variants.ts`,
    );
  writeFileSync(f, src.replace(p.find, p.replace));
}

/** Writes the variant project and returns its root. */
export function makeVariant(name) {
  const mutation = MUTATIONS[name];
  const v = VARIANTS[mutation ? mutation.base : name];
  if (!v) throw new Error(`unknown parity5 variant ${name}`);
  const root = join(out, 'variants', name);
  // Sources are rewritten; dist/<target> of other targets' builds is kept (each bake build
  // replaces only its own target directory).
  for (const d of ['src', 'fonts', 'native']) rmSync(join(root, d), { recursive: true, force: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  if (v.gen) {
    // A generated case (stickyCases): the fixture app's package, the case's markup and CSS.
    cpSync(join(repo, 'tests/sticky/package.json'), join(root, 'package.json'));
    writeFileSync(
      join(root, 'src/App.tsrx'),
      `// ${name} (generated by tests/e2e/parity5/variants.ts)\nexport function App() @{\n  <main class="case" data-testid="case">${caseMarkup(v.gen.html)}</main>\n}\n`,
    );
    writeFileSync(
      join(root, 'src/styles.css'),
      `${v.gen.css}\n.case div { background-color: #c9d4ea; } .case div div { background-color: #8fa3cc; } .case div div div { background-color: #4f6aa3; }\n`,
    );
  } else {
    cpSync(join(repo, v.dir, 'src'), join(root, 'src'), { recursive: true });
    cpSync(join(repo, v.dir, 'package.json'), join(root, 'package.json'));
    // The package's native module schema (`bakenative.package.schema`): without it a strict AOT
    // build of an app that calls its own native modules (norrow's NorrowShare) is refused.
    const schema = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).bakenative?.package?.schema;
    if (schema && existsSync(join(repo, v.dir, schema))) cpSync(join(repo, v.dir, schema), join(root, schema));
    // The app's native modules (native/<name>/<Name>.native.ts): a module the app calls without
    // its spec is a build error.
    if (existsSync(join(repo, v.dir, 'native')))
      cpSync(join(repo, v.dir, 'native'), join(root, 'native'), { recursive: true });
    // Project files the app's build reads (`project`: bake.config.ts, the PostCSS config, assets).
    for (const f of v.project ?? []) cpSync(join(repo, v.dir, f), join(root, f), { recursive: true });
  }
  if (v.nodeModules && !existsSync(join(root, 'node_modules')))
    symlinkSync(join(repo, v.dir, 'node_modules'), join(root, 'node_modules'), 'junction');
  for (const [to, from] of Object.entries<string>(v.files ?? {})) {
    mkdirSync(dirname(join(root, to)), { recursive: true });
    cpSync(join(here, from), join(root, to));
  }
  for (const p of v.patches) patch(root, p, name);
  // The face: next to the CSS for the web build (Vite hashes it into assets/), and in fonts/ for
  // the native bundle directory (the test hosts register every fonts/*.ttf before launching).
  cpSync(FONT_FILE, join(root, 'src/BakeParitySans-Regular.ttf'));
  mkdirSync(join(root, 'fonts'), { recursive: true });
  cpSync(FONT_FILE, join(root, 'fonts/BakeParitySans-Regular.ttf'));
  // More faces the native hosts register for the process (`processFonts`, as Bake Parity Sans).
  for (const f of v.processFonts ?? []) cpSync(join(here, f), join(root, 'fonts', basename(f)));
  const css = join(root, v.styles ?? 'src/styles.css');
  const base = existsSync(css) ? readFileSync(css, 'utf8') : '';
  // A stylesheet's @import rules stay first (Tailwind's `@import "tailwindcss"`).
  const imports = base.match(/^(?:\s*@import\b[^;]*;)+\s*/)?.[0] ?? '';
  writeFileSync(
    css,
    imports +
      DETERMINISM_CSS('./BakeParitySans-Regular.ttf') +
      (v.css ?? '') +
      base.slice(imports.length) +
      (mutation?.css ?? ''),
  );
  writeFileSync(join(root, 'src/parity5-freeze.js'), FREEZE_JS);
  const app = join(root, v.app ?? 'src/App.tsrx');
  writeFileSync(app, `import './parity5-freeze.js';\n` + readFileSync(app, 'utf8'));
  return root;
}

export const ALL = Object.keys(VARIANTS);
/** SwiftUI is Apple only; the platform tab bar is not drawn on Windows (CSS bar there). */
export const ANDROID_NOT_APPLICABLE = ALL.filter((v) => VARIANTS[v].platformUI === 'swiftUI');
export const ANDROID_VARIANTS = ALL.filter((v) => !ANDROID_NOT_APPLICABLE.includes(v) && onTarget(v, 'android'));
export const WINDOWS_NOT_APPLICABLE = ALL.filter((v) => ['swiftUI', 'tabBar'].includes(VARIANTS[v].platformUI));
export const WINDOWS_VARIANTS = ALL.filter(
  (v) => !WINDOWS_NOT_APPLICABLE.includes(v) && onTarget(v, 'windows') && !VARIANTS[v].a11yOnly,
);
/** The screens the Windows UI Automation test (a11y/windows.e2e.ts) opens in the desktop host. */
export const A11Y_VARIANTS = ['app-a11y', 'app-controls-sheet'];
