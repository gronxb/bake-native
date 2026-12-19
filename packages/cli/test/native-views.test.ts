// Native views from one spec (@bake-native/codegen, `bake native view gen`): the spec format and
// its fail-closed validation, slot order and signature, deterministic generation, the checked-in
// generated files of @bake-native/octane's own views, and what `bake build` finds in a bundle.
import assert from 'node:assert/strict';
import {
  kebab,
  parseViewSpec,
  readViewSpec,
  usedViews,
  viewCatalog,
  viewFiles as baseViewFiles,
  viewIssues,
  viewLines,
  viewMarker,
  viewRequires,
  viewSpecJson,
} from '@bake-native/codegen';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import { fnv1a64 } from '@bake-native/compiler';
import { octaneViewFiles } from '../../octane/compiler/native-view-codegen.ts';

const viewFiles = (v, opts = {}) => baseViewFiles(v, { clientFiles: octaneViewFiles, ...opts });
const here = fileURLToPath(new URL('.', import.meta.url));
const core = fileURLToPath(new URL('../../core/src/', import.meta.url));
const bake = join(here, '../dist/bake.js');
// A view with a JS component (an app's own view): the spec of the former public Video view, kept
// as the generator's sample (native-views.fixture-video.json). @bake-native/octane's own Video spec is the
// player behind the built-in <bake-view-video> (`element`: no JS side), tested below.
const VIDEO = JSON.parse(readFileSync(join(here, 'native-views.fixture-video.json'), 'utf8'));
const PLAYER = viewSpecJson(readFileSync(join(core, 'views/Video.native.ts'), 'utf8'), 'Video.native.ts');
const SUPPORT = JSON.parse(readFileSync(join(core, 'native-support.json'), 'utf8'));

const spec = (over = {}) => ({ format: 1, kind: 'view', name: 'Demo', size: 'css', ...over });
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return `${e.code}: ${e.message}`;
  }
  return 'ok';
};

test('a view spec: slots in name order, enum cases in declared order, the signature of its lines', () => {
  const v = parseViewSpec(VIDEO, 'Video.view.json');
  assert.equal(v.tag, 'bake-video');
  assert.deepEqual(
    v.props.map((p) => p.name),
    ['contentFit', 'loop', 'muted', 'paused', 'source'],
  );
  assert.deepEqual(
    v.events.map((e) => [e.name, e.type, e.throttleMs]),
    [
      ['onEnd', 'end', 0],
      ['onError', 'error', 0],
      ['onLoad', 'load', 0],
      ['onTimeUpdate', 'timeupdate', 250],
    ],
  );
  assert.deepEqual(
    v.events[2].payload.fields.map((f) => f.name),
    ['duration', 'height', 'width'],
    'record fields by name',
  );
  assert.deepEqual(v.props[0].type.cases, ['contain', 'cover', 'fill']);
  assert.deepEqual(
    v.commands.map((c) => c.name),
    ['pause', 'play', 'seek'],
  );
  assert.deepEqual(viewLines(v), [
    'Video.view:bake-video',
    'Video.size:natural(320,180),reports',
    "Video.prop.0.contentFit:'contain'|'cover'|'fill'=\"contain\"",
    'Video.prop.1.loop:boolean=false',
    'Video.prop.2.muted:boolean=false',
    'Video.prop.3.paused:boolean=true',
    'Video.prop.4.source:string',
    'Video.event.0.onEnd:void',
    'Video.event.1.onError:{code:string;message:string}',
    'Video.event.2.onLoad:{duration:number;height:number;width:number}',
    'Video.event.3.onTimeUpdate:{currentTime:number;duration:number}@250',
    'Video.command.pause()->void',
    'Video.command.play()->void',
    'Video.command.seek(number)->void',
  ]);
  assert.equal(v.signature, fnv1a64(viewLines(v).join('\n')));
  // The marker the core reads (bake_document::native_view, tests/native_views.rs uses the same).
  assert.deepEqual(viewMarker(v), {
    name: 'Video',
    natural: [320, 180],
    reports: true,
    events: ['end', 'error', 'load', 'timeupdate'],
    throttle: [0, 0, 0, 250],
  });
});

test('the signature changes with anything a host decodes by slot, not with docs or key order', () => {
  const base = parseViewSpec(VIDEO).signature;
  const reordered = JSON.parse(JSON.stringify(VIDEO));
  reordered.props = Object.fromEntries(Object.entries(VIDEO.props).reverse());
  reordered.doc = 'another doc';
  reordered.props.source = { ...reordered.props.source, doc: 'x' };
  assert.equal(parseViewSpec(reordered).signature, base, 'docs and JSON key order are not part of it');
  const changes = [
    (s) => {
      s.props.volume = { type: 'number' };
    },
    (s) => {
      s.props.paused.default = false;
    },
    (s) => {
      s.types.ContentFit = "'contain' | 'fill' | 'cover'";
    },
    (s) => {
      s.events.onTimeUpdate.throttleMs = 100;
    },
    (s) => {
      s.commands.seek.parameters[0].type = 'string';
    },
    (s) => {
      s.size = 'css';
    },
  ];
  for (const change of changes) {
    const s = JSON.parse(JSON.stringify(VIDEO));
    change(s);
    assert.notEqual(parseViewSpec(s).signature, base, change.toString());
  }
});

test('fail closed: names the box, the DOM or the element own are refused at spec time', () => {
  const cases = [
    [{ props: { style: { type: 'string' } } }, 'view-spec-reserved: x: props.style: "style" is a box attribute'],
    [{ props: { ariaLabel: { type: 'string' } } }, 'view-spec-reserved'],
    [{ props: { dataSource: { type: 'string' } } }, 'view-spec-reserved'],
    [{ props: { width: { type: 'number' } } }, 'view-spec-reserved'],
    [
      { props: { onReady: { type: 'boolean' } } },
      'view-spec-reserved: x: props.onReady: a prop named on<Name> reads as an event',
    ],
    [
      { props: { focus: { type: 'boolean' } } },
      'view-spec-reserved: x: props.focus: "focus" is a member of the web element',
    ],
    [{ events: { onClick: {} } }, 'view-spec-reserved: x: events.onClick: the box routes onClick itself'],
    [{ events: { onPointerDown: {} } }, 'view-spec-reserved'],
    [{ events: { onLayout: {} } }, 'view-spec-reserved'],
    [{ events: { onParentLayout: {} } }, 'view-spec-reserved'],
    [{ events: { onParentlayout: {} } }, 'view-spec-reserved'],
    [{ events: { onKeyUp: {} } }, 'view-spec-reserved'],
    [
      { events: { onFooBar: {}, onFoobar: {} } },
      'view-spec: x: events: onFooBar and onFoobar are both "foobar" events',
    ],
    [{ commands: { remove: {} } }, 'view-spec-reserved: x: commands.remove: "remove" is a member of the web element'],
    [
      { props: { zoom: { type: 'number' } }, commands: { zoom: {} } },
      'view-spec-reserved: x: commands.zoom: a prop has the same name',
    ],
    [{ commands: { go: { parameters: [{ name: 'promise', type: 'number' }] } } }, 'view-spec-reserved'],
    [{ props: { class: { type: 'string' } } }, 'view-spec-reserved'],
    [
      { props: { default: { type: 'string' } } },
      'view-spec-reserved: x: props.default: "default" is a keyword in a generated language',
    ],
    [
      { name: 'Header' },
      'view-spec-reserved: x: "name" Header would be element <bake-header>, which BakeNative already uses. Choose a different view name',
    ],
    [{ name: 'UiPicker' }, 'view-spec-reserved'],
  ];
  for (const [over, want] of cases) {
    const got = code(() => parseViewSpec(spec(over), 'x'));
    assert.ok(got.startsWith(want), `${JSON.stringify(over)}\n  got  ${got}\n  want ${want}`);
  }
});

test('fail closed: malformed specs', () => {
  const cases = [
    [{ format: 2 }, '"format" must be 1'],
    [{ kind: 'module' }, '"kind" must be "view"'],
    [{ name: 'video' }, '"name" must be UpperCamelCase'],
    [{ size: { natural: [1] } }, 'size.natural must be [width, height]'],
    [{ size: undefined }, '"size" must be "css"'],
    [{ extra: 1 }, 'spec: unknown key "extra"'],
    [{ props: { src: { type: 'string', required: true } } }, 'props.src: unknown key "required"'],
    [{ props: { src: { type: 'string[]' } } }, 'props.src: type "string[]" is not string, number, boolean or an enum'],
    [{ props: { fit: { type: 'Fit' } } }, 'props.fit: type "Fit" is not'],
    [{ types: { Fit: "'a' | 'a'" } }, 'types.Fit: a case appears twice'],
    [{ props: { n: { type: 'number', default: '1' } } }, 'props.n: default "1" is not a number'],
    [
      { types: { Fit: "'a' | 'b'" }, props: { fit: { type: 'Fit', default: 'c' } } },
      `props.fit: default "c" is not a 'a'|'b'`,
    ],
    [{ events: { onLoad: { payload: 'Nope' } } }, 'events.onLoad: payload "Nope" must name a record'],
    [{ events: { onLoad: { throttleMs: -1 } } }, 'events.onLoad: throttleMs must be a whole number'],
    [{ events: { load: {} } }, 'events.load: an event name is on<Name>'],
    [{ types: { P: '{ a: number[] }' } }, 'types.P: cannot read field "a: number[]"'],
    [
      {
        commands: {
          seek: {
            parameters: [
              { name: 'a', type: 'number' },
              { name: 'a', type: 'number' },
            ],
          },
        },
      },
      'commands.seek: a parameter name appears twice',
    ],
  ];
  for (const [over, want] of cases) {
    const got = code(() => parseViewSpec(spec(over), 'x'));
    assert.ok(got.startsWith('view-spec: x: ' + want), `${JSON.stringify(over)}\n  got  ${got}\n  want ${want}`);
  }
});

test('generation is a pure function of the spec', () => {
  const spec = parseViewSpec(VIDEO);
  const a = viewFiles(spec);
  const shuffled = JSON.parse(JSON.stringify(VIDEO));
  for (const k of ['props', 'events', 'commands', 'types'])
    shuffled[k] = Object.fromEntries(Object.entries(VIDEO[k]).reverse());
  const b = viewFiles(parseViewSpec(shuffled));
  assert.deepEqual(a, b);
  assert.deepEqual(
    a.map((f) => f.path),
    [
      'Video.tsrx',
      'Video.d.ts',
      'VideoElementBase.js',
      'apple/VideoViewSpec/VideoViewSpec.swift',
      'apple/VideoViewSpec/VideoViewInterop.swift',
      'apple/VideoViewJSI/include/VideoViewJSIApple.h',
      'apple/VideoViewJSI/VideoViewJSIApple.cpp',
      'VideoViewSpec.kt',
      'video_view_spec.rs',
      'VideoViewJSI.h',
      'VideoViewAndroid.h',
    ],
  );
  for (const f of a) {
    assert.doesNotMatch(f.text, /\/Users\/|[A-Z]:\\|\d{4}-\d{2}-\d{2}T/, `${f.path}: no absolute path or date`);
    assert.ok(f.text.includes(spec.signature), `${f.path} names the signature`);
  }
});

test('generated code has no JSON on the prop / event path and no Objective-C', () => {
  const files = Object.fromEntries(viewFiles(parseViewSpec(VIDEO)).map((f) => [f.path, f.text]));
  for (const [path, text] of Object.entries(files)) {
    if (path.endsWith('.js') || path.endsWith('.tsrx') || path.endsWith('.d.ts')) continue;
    assert.doesNotMatch(
      text,
      /JSONSerialization|JSONDecoder|JSONEncoder|serde_json|org\.json|JSONObject|Json::parse|JSON\.parse|JSON\.stringify|nlohmann/,
      `${path}: no JSON`,
    );
  }
  const swift = files['apple/VideoViewSpec/VideoViewSpec.swift'];
  const interop = files['apple/VideoViewSpec/VideoViewInterop.swift'];
  for (const [path, text] of Object.entries(files).filter(([p]) => p.startsWith('apple/'))) {
    assert.doesNotMatch(
      text,
      /@objc|NSObject|NSClassFromString|#selector|import Foundation|\.mm\b/,
      `${path}: no Objective-C`,
    );
  }
  assert.match(swift, /case 4: next\.source = \(value\.kind == \.string \? value\.text : nil\)/, 'decode by slot');
  assert.match(
    swift,
    /public nonisolated final func emitLoad\(_ view: V, _ event: Loaded\) \{\n    emit\(view, event: 2, \[/,
  );
  assert.match(
    swift,
    /public final override func apply\(_ view: V, _ props: \[BakeViewValue\], first: Bool\)/,
    'owned props',
  );
  assert.match(interop, /^internal import VideoViewJSI$/m, 'the C++ module stays out of the public interface');
  assert.match(interop, /table\.seek = \{ ctx, node, seconds, promise in/, 'one C++ entry point per command, typed');
  assert.match(
    files['apple/VideoViewJSI/VideoViewJSIApple.cpp'],
    /catch \(\.\.\.\)/,
    'no C++ exception unwinds into Swift',
  );
  assert.doesNotMatch(files['apple/VideoViewJSI/include/VideoViewJSIApple.h'], /jsi\.h/, 'Swift imports no JSI');
  const kt = files['VideoViewSpec.kt'];
  assert.match(kt, /import io\.github\.expo\.kolibri\.CalledFromNative/);
  assert.match(
    kt,
    /@CalledFromNative\(by = "VideoViewJSI\.h"\)\nabstract class VideoViewSpec/,
    'R8 keeps the class C++ finds by name',
  );
  assert.match(
    kt,
    /override fun apply\(view: V, props: List<ViewValue>, first: Boolean\)/,
    'the values, not the lent record',
  );
  assert.match(
    kt,
    /@CalledFromNative\n    fun callSeek\(node: Long, seconds: Double, promise: BakeNativePromise<Unit>\)/,
  );
  assert.doesNotMatch(kt, /Java_|fbjni|JSONObject/);
  const tsrx = files['Video.tsrx'];
  assert.match(tsrx, /data-bake-props=\{slots\(props\)\}/);
  assert.match(
    tsrx,
    /onLoad=\{props\.onLoad && \(\(v\) => props\.onLoad\(\{ duration: v\[0\], height: v\[1\], width: v\[2\] \}\)\)\}/,
    'native: values in slot order, named by generated code',
  );
  assert.match(
    tsrx,
    /onload=\{props\.onLoad && \(\(ev\) => props\.onLoad\(ev\.detail\)\)\}/,
    'web: the CustomEvent detail',
  );
  assert.match(files['VideoViewJSI.h'], /define\(rt, "Video", "seek", 2, /);
  assert.match(
    files['VideoViewJSI.h'],
    /args\[1\]\.isNumber\(\) \? std::optional<double>\(args\[1\]\.getNumber\(\)\)/,
    'JSI value -> C++ type, no lookup',
  );
});

test('the checked-in generated files of built-in views are current', () => {
  for (const [name, entry] of Object.entries(SUPPORT.views)) {
    if (name.startsWith('$')) continue;
    const v = readViewSpec(readFileSync(join(core, entry.spec), 'utf8'), entry.spec);
    for (const f of viewFiles(v, { source: entry.spec.split('/').pop() })) {
      const file = join(core, 'views/generated', f.path);
      assert.ok(existsSync(file), `${file} is missing: bake native view gen ${entry.spec}`);
      // A checkout with core.autocrlf has CRLF files: line endings are not content.
      assert.equal(
        readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
        f.text,
        `${f.path} is stale: bake native view gen ${entry.spec}`,
      );
    }
  }
});

test('bake native view gen writes, and --check fails on a stale file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-view-gen-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'native/views'), { recursive: true });
  const file = join(dir, 'native/views/Gauge.view.json');
  writeFileSync(
    file,
    JSON.stringify(spec({ name: 'Gauge', props: { value: { type: 'number', default: 0 } }, events: { onTap2: {} } })),
  );
  const run = (...args) =>
    spawnSync(process.execPath, [bake, 'native', 'view', 'gen', ...args], { cwd: dir, encoding: 'utf8' });
  let r = run('native/views/Gauge.view.json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(dir, 'native/views/generated')).sort(), [
    'Gauge.d.ts',
    'Gauge.tsrx',
    'GaugeElementBase.js',
    'GaugeViewAndroid.h',
    'GaugeViewJSI.h',
    'GaugeViewSpec.kt',
    'apple',
    'gauge_view_spec.rs',
  ]);
  assert.match(readFileSync(join(dir, 'native/views/generated/Gauge.tsrx'), 'utf8'), /from '\.\.\/Gauge\.web\.js'/);
  r = run('--check', 'native/views/Gauge.view.json');
  assert.equal(r.status, 0, r.stderr);
  writeFileSync(join(dir, 'native/views/generated/Gauge.tsrx'), 'stale');
  r = run('--check', 'native/views/Gauge.view.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr + r.stdout, /generated view files are stale/);
  writeFileSync(file, JSON.stringify(spec({ name: 'Gauge', props: { style: { type: 'string' } } })));
  r = run('native/views/Gauge.view.json');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /props\.style: "style" is a box attribute/);
});

test('bake native view gen selects the app renderer and only requires a web implementation for a web target', (t) => {
  const app = mkdtempSync(join(tmpdir(), 'bake-react-view-gen-'));
  onTestFinished(() => rmSync(app, { recursive: true, force: true }));
  const dir = join(app, 'native/views');
  const out = join(app, 'src/components');
  mkdirSync(dir, { recursive: true });
  mkdirSync(out, { recursive: true });
  mkdirSync(join(app, 'node_modules/@bake-native'), { recursive: true });
  symlinkSync(join(here, '../../react'), join(app, 'node_modules/@bake-native/react'), 'junction');
  const file = join(dir, 'Video.view.json');
  writeFileSync(file, JSON.stringify(VIDEO));
  // Generate from outside the app into a non-default directory.
  const run = (...args) =>
    spawnSync(process.execPath, [bake, 'native', 'view', 'gen', file, '--out', out, ...args], { encoding: 'utf8' });
  const js = join(out, 'Video.js');
  writeFileSync(join(app, 'src/App.tsx'), '');
  let result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(join(out, 'Video.tsrx')));
  assert.match(readFileSync(js, 'utf8'), /from '\.\.\/\.\.\/native\/views\/Video\.web\.js'/);
  assert.match(readFileSync(join(out, 'Video.d.ts'), 'utf8'), /seek\(seconds: number\): Promise<void>/);

  writeFileSync(join(app, 'bake.config.mjs'), "export default { renderer: 'react', targets: ['ios'] };");
  result = run('--check');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Video\.js/);
  result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(readFileSync(js, 'utf8'), /Video\.web\.js|from 'octane'/);
  assert.equal(run('--check').status, 0);
});

test('the player behind <bake-view-video>: an element-backed spec, its lines, no JS side', () => {
  const v = parseViewSpec(PLAYER, 'Video.view.json');
  assert.equal(v.tag, 'bake-view-video', 'the element is the tag the bundle renders');
  assert.equal(v.element, 'bake-view-video');
  // Slot order is what bake_document::media::slot / event hard-code (bake-core media.rs tests read the spec too).
  assert.deepEqual(
    v.props.map((p) => p.name),
    ['autoplay', 'fitHeight', 'fitWidth', 'fitX', 'fitY', 'loop', 'muted', 'preload', 'showFrames', 'source'],
  );
  assert.deepEqual(
    v.events.map((e) => [e.type, e.throttleMs]),
    [
      ['ended', 0],
      ['error', 0],
      ['loadedmetadata', 0],
      ['pause', 0],
      ['play', 0],
      ['timeupdate', 250],
    ],
  );
  assert.deepEqual(
    v.commands.map((c) => c.name),
    ['pause', 'play', 'seek'],
  );
  assert.equal(viewLines(v)[0], 'Video.view:bake-view-video');
  assert.equal(viewLines(v)[1], 'Video.size:natural(300,150),reports');
  const files = viewFiles(v).map((f) => f.path);
  assert.ok(!files.some((p) => /\.(tsrx|d\.ts|js)$/.test(p)), 'no JS component, types or web element');
  assert.deepEqual(files, [
    'apple/VideoViewSpec/VideoViewSpec.swift',
    'apple/VideoViewSpec/VideoViewInterop.swift',
    'apple/VideoViewJSI/include/VideoViewJSIApple.h',
    'apple/VideoViewJSI/VideoViewJSIApple.cpp',
    'VideoViewSpec.kt',
    'video_view_spec.rs',
    'VideoViewJSI.h',
    'VideoViewAndroid.h',
  ]);
  assert.match(
    code(() => parseViewSpec({ ...PLAYER, element: 'Video' })),
    /view-spec: .*"element" must be a lowercase/,
  );
});

test('catalog, used views, issues and requires', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bake-view-catalog-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'native/views'), { recursive: true });
  writeFileSync(join(root, 'native/views/MapView.view.json'), JSON.stringify(spec({ name: 'MapView' })));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ bakenative: { views: { MapView: { android: 'android/src/main/kotlin' } } } }),
  );
  const io = {
    support: SUPPORT,
    packageRoot: core,
    readFile: (f) => readFileSync(f, 'utf8'),
    listDir: (d) => readdirSync(d),
    exists: existsSync,
  };
  const catalog = viewCatalog(root, io);
  assert.deepEqual(
    catalog.map((v) => [v.name, v.tag, v.targets, v.source]),
    [
      ['MapView', 'bake-map-view', ['web', 'android'], 'app'],
      ['Video', 'bake-view-video', ['web', 'windows', 'mac', 'ios', 'android'], '@bake-native/core'],
    ],
  );
  // <bake-view-video> links the player (requires.views); the former <bake-video> tag is nothing.
  assert.deepEqual(usedViews(['bake-view-video', 'bake-header'], catalog), ['Video']);
  assert.deepEqual(usedViews(['bake-video'], catalog), []);
  assert.deepEqual(usedViews(new Set(['bake-map-view', 'bake-view-video']), catalog), ['MapView', 'Video']);
  assert.deepEqual(viewIssues(['MapView', 'Video'], catalog, 'android'), [], 'the app and Android implement both');
  const issues = viewIssues(['MapView', 'Video'], catalog, 'ios');
  assert.deepEqual(
    issues.map((i) => [i.id, i.file]),
    [['view-map-view', 'native/views/MapView.view.json']],
    'iOS implements Video',
  );
  assert.match(
    issues[0].message,
    /<bake-map-view> \(the MapView view\) is not supported on ios: .*\(view-map-view\)\.$/,
  );
  for (const target of ['windows', 'mac', 'ios', 'android'])
    assert.deepEqual(viewIssues(['Video'], catalog, target), [], `${target} implements Video`);
  assert.deepEqual(viewRequires(['Video'], catalog), { Video: catalog[1].signature });
  // Two declarations of one name are refused.
  writeFileSync(join(root, 'native/views/Video.view.json'), JSON.stringify(spec({ name: 'Video' })));
  assert.throws(() => viewCatalog(root, io), /view Video is also declared by/);
  assert.equal(kebab('WebView'), 'web-view');
  assert.equal(kebab('HTMLView'), 'html-view');
});

test('viewCommand: the element method on the web, the JSI host function on native, E_DETACHED / E_UNAVAILABLE', async () => {
  const { viewCommand } = await import('@bake-native/core');
  await assert.rejects(viewCommand(null, 'Video', 'play', []), { code: 'E_DETACHED' });
  // Web: the element (a DOM node: no numeric id) runs the method.
  const calls = [];
  const el = {
    localName: 'bake-video',
    seek: async (s) => {
      calls.push(s);
      return 'done';
    },
  };
  assert.equal(await viewCommand(el, 'Video', 'seek', [3]), 'done');
  assert.deepEqual(calls, [3]);
  await assert.rejects(viewCommand(el, 'Video', 'play', []), { code: 'E_UNAVAILABLE' });
  // Native: the node handle ({id}) goes to __bnViews.<View>.<command> or __bn.invokeViewCommand.
  const node = { id: 42 };
  await assert.rejects(
    viewCommand(node, 'Video', 'play', []),
    { code: 'E_UNAVAILABLE' },
    'the host does not implement it',
  );
  globalThis.__bnViews = { Video: { seek: (id, s) => Promise.resolve([id, s]) } };
  try {
    assert.deepEqual(await viewCommand(node, 'Video', 'seek', [1.5]), [42, 1.5]);
  } finally {
    delete globalThis.__bnViews;
  }
  globalThis.__bn = { invokeViewCommand: (id, view, cmd, args) => Promise.resolve([id, view, cmd, ...args]) };
  try {
    assert.deepEqual(await viewCommand(node, 'Video', 'seek', [2.5]), [42, 'Video', 'seek', 2.5]);
  } finally {
    delete globalThis.__bn;
  }
});

test('interactive and permissions: opt-in signature lines, marker, platform specs, and fail-closed validation', () => {
  const plain = parseViewSpec(spec({ name: 'Plain' }));
  assert.equal(plain.interactive, false);
  assert.deepEqual(plain.permissions, []);
  assert.equal(viewMarker(plain).interactive, undefined);
  assert.ok(!viewLines(plain).some((l) => l.includes('.interactive:') || l.includes('.permissions:')));

  const interactive = parseViewSpec(spec({ name: 'Plain', interactive: true }));
  assert.equal(interactive.interactive, true);
  assert.equal(viewMarker(interactive).interactive, true);
  assert.ok(viewLines(interactive).includes('Plain.interactive:true'));
  assert.notEqual(interactive.signature, plain.signature);

  const permA = parseViewSpec(spec({ name: 'Plain', permissions: ['microphone', 'camera', 'camera'] }));
  const permB = parseViewSpec(spec({ name: 'Plain', permissions: ['camera', 'microphone'] }));
  assert.deepEqual(permA.permissions, ['camera', 'microphone']);
  assert.equal(permA.signature, permB.signature, 'deduplication and sorting keep signatures deterministic');
  assert.ok(viewLines(permA).includes('Plain.permissions:camera,microphone'));
  assert.notEqual(permA.signature, plain.signature);

  const both = parseViewSpec(spec({ name: 'Plain', interactive: true, permissions: ['camera'] }));
  const files = Object.fromEntries(viewFiles(both).map((f) => [f.path, f.text]));
  assert.match(
    files['apple/PlainViewSpec/PlainViewSpec.swift'],
    /public nonisolated class var isInteractive: Bool \{ true \}/,
  );
  assert.match(
    files['apple/PlainViewSpec/PlainViewSpec.swift'],
    /public nonisolated class var permissions: \[String\] \{ \["camera"\] \}/,
  );
  assert.match(files['PlainViewSpec.kt'], /const val INTERACTIVE: Boolean = true/);
  assert.match(files['PlainViewSpec.kt'], /val isInteractive: Boolean = true/);
  assert.match(files['PlainViewSpec.kt'], /val PERMISSIONS: List<String> = listOf\("camera"\)/);
  assert.match(files['plain_view_spec.rs'], /pub const INTERACTIVE: bool = true;/);
  assert.match(files['plain_view_spec.rs'], /pub const PERMISSIONS: &\[&str\] = &\["camera"\];/);
  assert.match(files['Plain.tsrx'], /"interactive":true/);

  // Fail closed on invalid values.
  assert.match(
    code(() => parseViewSpec(spec({ interactive: 'yes' }), 'x')),
    /view-spec: x: "interactive" must be a boolean/,
  );
  assert.match(
    code(() => parseViewSpec(spec({ permissions: 'camera' }), 'x')),
    /view-spec: x: "permissions" must be an array/,
  );
  assert.match(
    code(() => parseViewSpec(spec({ permissions: ['Camera'] }), 'x')),
    /view-spec: x: permissions: "Camera" must be a lowercase permission identifier/,
  );
  assert.match(
    code(() => parseViewSpec(spec({ permissions: ['camera extra'] }), 'x')),
    /view-spec: x: permissions: "camera extra" must be a lowercase permission identifier/,
  );
});

test('first-party native views (WebView, CameraView, LottieView, MapView, BlurView): specs, codegen, no ObjC, web modules', async () => {
  const expected = [
    {
      name: 'WebView',
      tag: 'bake-web-view',
      role: 'region',
      interactive: true,
      permissions: [],
      natural: null,
      props: ['allowsInlineMediaPlayback', 'bounces', 'html', 'javaScriptEnabled', 'sourceUrl', 'userAgent'],
      events: ['onLoadEnd', 'onLoadError', 'onLoadStart', 'onMessage', 'onNavigationChange'],
      commands: ['goBack', 'goForward', 'injectJavaScript', 'postMessage', 'reload', 'stopLoading'],
    },
    {
      name: 'CameraView',
      tag: 'bake-camera-view',
      role: 'region',
      interactive: false,
      permissions: ['camera'],
      natural: [320, 240],
      props: ['active', 'barcodeScanning', 'facing', 'torch', 'zoom'],
      events: ['onBarcodeScanned', 'onCameraError', 'onCameraReady'],
      commands: ['startRecording', 'stopRecording', 'takePhoto'],
    },
    {
      name: 'LottieView',
      tag: 'bake-lottie-view',
      role: 'img',
      interactive: false,
      permissions: [],
      natural: [200, 200],
      props: ['autoPlay', 'loop', 'progress', 'resizeMode', 'source', 'speed'],
      events: ['onError', 'onFinish', 'onLoad'],
      commands: ['pause', 'play', 'reset', 'seek'],
    },
    {
      name: 'MapView',
      tag: 'bake-map-view',
      role: 'region',
      interactive: true,
      permissions: [],
      natural: null,
      props: [
        'latitude',
        'latitudeDelta',
        'longitude',
        'longitudeDelta',
        'mapType',
        'markersJson',
        'showsUserLocation',
      ],
      events: ['onMapReady', 'onMarkerPress', 'onRegionChange'],
      commands: ['animateToRegion', 'fitToMarkers'],
    },
    {
      name: 'BlurView',
      tag: 'bake-blur-view',
      role: 'presentation',
      interactive: false,
      permissions: [],
      natural: null,
      props: ['intensity', 'tint'],
      events: [],
      commands: [],
    },
  ];

  for (const item of expected) {
    const specPath = join(core, `views/${item.name}.native.ts`);
    const webPath = join(core, `views/${item.name}.web.js`);
    assert.ok(existsSync(specPath), `${specPath} exists`);
    assert.ok(existsSync(webPath), `${webPath} exists`);

    const v = readViewSpec(readFileSync(specPath, 'utf8'), `${item.name}.native.ts`);
    assert.equal(v.name, item.name);
    assert.equal(v.tag, item.tag);
    assert.equal(v.role, item.role);
    assert.equal(v.interactive, item.interactive);
    assert.deepEqual(v.permissions, item.permissions);
    assert.deepEqual(v.size.natural, item.natural);
    assert.deepEqual(
      v.props.map((p) => p.name),
      item.props,
    );
    assert.deepEqual(
      v.events.map((e) => e.name),
      item.events,
    );
    assert.deepEqual(
      v.commands.map((c) => c.name),
      item.commands,
    );

    const files = viewFiles(v, { source: `${item.name}.native.ts` });
    assert.equal(files.length, 11, `${item.name}: generates all 11 multi-platform files`);
    assert.deepEqual(files, viewFiles(v, { source: `${item.name}.native.ts` }), `${item.name}: deterministic`);

    const byPath = Object.fromEntries(files.map((f) => [f.path, f.text]));
    for (const f of files) {
      assert.ok(f.text.includes(v.signature), `${item.name}/${f.path} embeds signature`);
      assert.doesNotMatch(f.text, /\/Users\/|[A-Z]:\\|\d{4}-\d{2}-\d{2}T/, `${item.name}/${f.path}: no paths/dates`);
      if (!f.path.endsWith('.js') && !f.path.endsWith('.tsrx') && !f.path.endsWith('.d.ts')) {
        assert.doesNotMatch(
          f.text,
          /JSONSerialization|JSONDecoder|JSONEncoder|serde_json|org\.json|JSONObject|Json::parse|JSON\.parse|JSON\.stringify|nlohmann/,
          `${item.name}/${f.path}: no JSON`,
        );
      }
      if (f.path.startsWith('apple/')) {
        assert.doesNotMatch(
          f.text,
          /@objc|NSObject|NSClassFromString|#selector|import Foundation|\.mm\b/,
          `${item.name}/${f.path}: zero Objective-C`,
        );
      }
    }

    const swiftSpec = byPath[`apple/${item.name}ViewSpec/${item.name}ViewSpec.swift`];
    const ktSpec = byPath[`${item.name}ViewSpec.kt`];
    const rsSpec = byPath[`${kebab(item.name).replace(/-/g, '_')}_view_spec.rs`];
    if (item.interactive) {
      assert.match(swiftSpec, /isInteractive: Bool \{ true \}/);
      assert.match(ktSpec, /const val INTERACTIVE: Boolean = true/);
      assert.match(rsSpec, /pub const INTERACTIVE: bool = true;/);
      assert.equal(viewMarker(v).interactive, true);
    } else {
      assert.doesNotMatch(swiftSpec, /isInteractive/);
      assert.doesNotMatch(ktSpec, /INTERACTIVE/);
      assert.doesNotMatch(rsSpec, /INTERACTIVE/);
      assert.equal(viewMarker(v).interactive, undefined);
    }

    if (item.name === 'BlurView') {
      assert.match(swiftSpec, /case `default` = 2/, 'Swift keyword enum case is escaped');
      assert.match(swiftSpec, /tint: \.`default`/, 'Swift keyword enum default is escaped');
    }

    // Web module imports cleanly and exports define<Name>Element().
    const webMod = await import(`../../core/src/views/${item.name}.web.js`);
    assert.equal(typeof webMod[`define${item.name}Element`], 'function', `${item.name}.web.js exports define function`);
  }
});
