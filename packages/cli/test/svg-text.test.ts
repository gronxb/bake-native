// #580: SVG text is refused with a clear error, on native and web, from the one support list.
// What the build cannot see (a string made at run time) gives one warning per source in development.
// In the browser: tests/e2e/svg-text/web.test.ts. Network files: packages/core/src/signal/svg-text-notice.test.ts.
//   pnpm exec vitest run packages/cli/test/svg-text.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { describe, onTestFinished, test, vi } from 'vitest';
import { SUPPORT } from '@bake-native/compiler';
import { createMockHost } from '../../core/src/signal/mock-host.js';
import { createSignalSession } from '../../core/src/signal/signal-driver.js';
import { nativeMarkupIssues } from '../../compiler/src/fail-closed/support.ts';
import { lowerViews as lowerOctane } from '../../octane/compiler/lower-views.ts';
import { lowerViews as lowerReact } from '../../react/compiler/intrinsics.ts';
import { imageAssets } from '../src/assets.ts';
import { nativeDefines } from '../src/build-bundle.ts';
import { migratePrimitives } from '../src/migrate-primitives.ts';

const TARGETS = ['web', 'ios', 'android', 'mac', 'windows'];
const TAGS = ['text', 'tspan', 'textPath'];
const WAY_OUT = /\bText\b.*over the SVG/;

/** The message is right on every target and does not send people back to SVG text. */
function assertRefusal(message: string, what: string) {
  assert.match(message, WAY_OUT, what);
  assert.doesNotMatch(message, /on native targets|Use <svg-text>|<svg><text/, what);
}
function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return '(no error)';
}

test('the support list refuses every SVG text element with one reason and one way out', () => {
  for (const tag of TAGS) {
    assert.equal(SUPPORT.elements.supported[tag], undefined, tag);
    const entry = SUPPORT.elements.unsupported[tag];
    assert.equal(entry?.svg, true, tag);
    assert.match(entry.instead, WAY_OUT, tag);
    assert.deepEqual(entry, SUPPORT.elements.unsupported.text);
  }
});

// A package that does not declare its renderer keeps <text> as written (#586). That is the Text
// primitive, not SVG text, so neither "place Text over the SVG" nor "put it inside <svg>" helps.
test('<text> outside an SVG is not reported as SVG text', () => {
  for (const target of TARGETS.slice(1)) {
    const [finding] = nativeMarkupIssues('text', [], [], target);
    assert.ok(finding, target);
    assert.doesNotMatch(finding.message, /over the SVG|inside <svg>|enclosing <svg>/, target);
    const [inside] = nativeMarkupIssues('text', [], [], target, true);
    assertRefusal(inside?.message ?? '(no error)', target);
  }
});

const renderers = {
  react: { file: '/app/src/App.tsx', lower: lowerReact, wrap: (jsx: string) => `export const App = () => ${jsx}` },
  octane: { file: '/app/src/App.tsrx', lower: lowerOctane, wrap: (jsx: string) => `export function App() @{ ${jsx} }` },
};
describe.each(Object.entries(renderers))('%s', (name, { file, lower, wrap }) => {
  const compile = (jsx: string, target: string, head = '') =>
    lower(`${head}\n${wrap(jsx)}`, file, target, target === 'web', { checkCss() {} })?.code;

  test.each(TARGETS)('SVG text fails the build with its file and line: %s', (target) => {
    for (const tag of [...TAGS, 'svg-text']) {
      for (const jsx of [`<svg><${tag}>a</${tag}></svg>`, `<svg><g><${tag} x="1" /></g></svg>`]) {
        const message = messageOf(() => compile(jsx, target));
        assert.ok(message.startsWith(file + ':2: '), `${jsx}: ${message}`);
        assertRefusal(message, jsx);
      }
    }
  });

  test.each(TARGETS)('an Svg under another name is the same SVG: %s', (target) => {
    const head = `import { Svg as Icon } from '@bake-native/${name}';`;
    for (const tag of TAGS)
      assertRefusal(
        messageOf(() => compile(`<Icon><${tag}>a</${tag}></Icon>`, target, head)),
        tag,
      );
  });

  test.each(TARGETS)('a component that returns a part of SVG text is refused too: %s', (target) => {
    for (const tag of ['tspan', 'textPath', 'svg-text'])
      assertRefusal(
        messageOf(() => compile(`<${tag}>a</${tag}>`, target)),
        tag,
      );
  });

  test.each(TARGETS)('Text over the SVG and the SVG title build: %s', (target) => {
    const jsx = '<view><svg><title>Visits</title><path d="M0 0" /></svg><text>Mon</text></view>';
    assert.doesNotThrow(() => compile(jsx, target));
  });
});

test.each(TARGETS)('react: a literal createElement of SVG text is refused: %s', (target) => {
  const head = "import { createElement } from 'react';";
  for (const tag of ['tspan', 'textPath'])
    assertRefusal(
      messageOf(() =>
        lowerReact(`${head}\nexport const App = () => createElement('${tag}');`, '/app/src/App.tsx', target, false, {
          checkCss() {},
        }),
      ),
      tag,
    );
});

describe('plain JS on native', () => {
  const draw = (type: string) => {
    const session = createSignalSession(createMockHost());
    const commands = [
      { op: 'create', id: 1, type: 'svg' },
      { op: 'create', id: 2, type: 'g' },
      { op: 'create', id: 3, type },
      { op: 'insert', id: 3, parent: 2 },
      { op: 'insert', id: 2, parent: 1 },
      { op: 'insert', id: 1, parent: null },
    ];
    session.applyBatch({ commands }, {}, () => {});
  };

  test.each([...TAGS, 'svg-text', 'Text', 'bake-text'])('<%s> in an SVG throws the same error', (type) => {
    assertRefusal(
      messageOf(() => draw(type)),
      type,
    );
  });

  test('shapes and the title still draw', () => {
    for (const type of ['path', 'title']) assert.doesNotThrow(() => draw(type));
  });
});

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${body}</svg>`;
const WITH_TEXT = {
  text: svg('<text>Mon</text>'),
  empty: svg('<g><text x="1"/></g>'),
  prefixed: svg('<s:text xmlns:s="http://www.w3.org/2000/svg">Mon</s:text>'),
};
const WITHOUT_TEXT = {
  title: svg('<title>text</title><path d="M0 0"/>'),
  comment: svg('<!-- <text>Mon</text> --><path d="M0 0"/>'),
  cdata: svg('<desc><![CDATA[<text>]]></desc>'),
  attribute: svg('<path aria-label="&lt;text>" d="M0 0"/>'),
};

describe.each(TARGETS)('a bundled .svg file: %s', (target) => {
  function check(content: string, use: 'import' | 'source' | 'css', url = './chart.svg') {
    const root = mkdtempSync(join(tmpdir(), 'bake-svg-text-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'src'));
    const file = join(root, 'src/chart.svg');
    writeFileSync(file, content);
    const { plugin, errors } = imageAssets(root, target) as any;
    if (use === 'import') plugin.load(file);
    else if (use === 'source') plugin.transform('\n<Image source="./chart.svg" />', join(root, 'src/App.tsx'));
    else plugin.transform(`\n.a { background-image: url(${url}) }`, join(root, 'src/app.css'));
    return errors;
  }

  test.each(['import', 'source', 'css'] as const)('with text fails the build: %s', (use) => {
    for (const [name, content] of Object.entries(WITH_TEXT)) {
      const errors = check(content, use);
      assert.deepEqual(
        errors.map((e: any) => e.id),
        ['image-svg-text'],
        name,
      );
      assert.equal(errors[0].line, use === 'import' ? 1 : 2);
      assert.match(errors[0].message, /chart\.svg/);
      assertRefusal(errors[0].message, name);
    }
  });

  test.each(['import', 'source', 'css'] as const)('that only mentions text builds: %s', (use) => {
    for (const [name, content] of Object.entries(WITHOUT_TEXT)) assert.deepEqual(check(content, use), [], name);
  });

  // In CSS a path without ./ is relative to the stylesheet too, and Vite puts the file into the bundle of every target.
  test('named without ./ in a stylesheet fails the build', () => {
    for (const url of ['chart.svg', '"chart.svg"', 'chart.svg#icon', '../src/chart.svg'])
      assert.deepEqual(
        check(WITH_TEXT.text, 'css', url).map((e: any) => e.id),
        ['image-svg-text'],
        url,
      );
    for (const url of ['https://a.test/chart.svg', '//a.test/chart.svg', '/chart.svg', 'missing.svg', '#chart.svg'])
      assert.deepEqual(check(WITH_TEXT.text, 'css', url), [], url);
  });

  test('a literal data: URI with text fails the build', () => {
    const { plugin, errors } = imageAssets(tmpdir(), target) as any;
    const uris = [
      'data:image/svg+xml,' + encodeURIComponent(WITH_TEXT.text),
      'data:image/svg+xml;base64,' + Buffer.from(WITH_TEXT.text).toString('base64'),
    ];
    for (const uri of uris) plugin.transform(`<Image source="${uri}" />`, join(tmpdir(), 'src/App.tsx'));
    assert.deepEqual(
      errors.map((e: any) => e.id),
      ['image-svg-text', 'image-svg-text'],
    );
  });
});

test('native development warns once per source for SVG text made at run time, and draws the rest', () => {
  const said: string[] = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args) => void said.push(args.join(' ')));
  onTestFinished(() => vi.restoreAllMocks());
  const uri = (body: string) => 'data:image/svg+xml,' + encodeURIComponent(svg(body));
  const [mon, tue, plain] = [
    uri('<text>Mon</text>'),
    uri(`<text>${'Tue'.repeat(5_000)}</text>`),
    uri('<path d="M0 0"/>'),
  ];
  // The build does not read the code of installed packages, so `mon` from one gets here.
  const { plugin, errors } = imageAssets(tmpdir(), 'android') as any;
  for (const file of ['node_modules/icons/index.js', '.bake/vite/deps/icons.js'])
    plugin.transform(`export const icon = ${JSON.stringify(mon)};`, join(tmpdir(), file));
  assert.deepEqual(errors, []);
  const host = createMockHost();
  const session = createSignalSession(host);
  const commands = [mon, mon, tue, plain].flatMap((src, i) => [
    { op: 'create', id: i + 1, type: 'bake-image', props: { src } },
    { op: 'insert', id: i + 1, parent: null },
  ]);
  session.applyBatch({ commands }, {}, () => {});
  assert.equal(host.root().children.length, 4);
  assert.equal(said.length, 2, said.join('\n'));
  for (const message of said) {
    assertRefusal(message, message);
    assert.ok(message.length < 400, 'a long source is shortened');
  }
});

// The runtime files that set an image source and pass on its load event, built with the constants of a real build. The dev bundle
// shows that the check can see the code.
test('a release bundle does not contain the check of network SVG files', async () => {
  const core = join(import.meta.dirname, '../../core/src/signal');
  const code = async (command: string) => {
    const entry = '\0svg-text-entry';
    const result: any = await build({
      root: core,
      configFile: false,
      mode: 'production',
      logLevel: 'silent',
      define: nativeDefines('android', { command }, {} as any, false, false),
      plugins: [
        {
          name: 'svg-text-entry',
          resolveId: (id) => (id === entry ? id : null),
          load: (id) =>
            id === entry
              ? ['properties', 'direct-mutations', 'signal-driver']
                  .map((name) => `export * from ${JSON.stringify(join(core, name + '.js').replaceAll('\\', '/'))};`)
                  .join('\n')
              : null,
        },
      ],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: entry, preserveEntrySignatures: 'strict', output: { format: 'es' } },
      },
    });
    return [result]
      .flat()[0]
      .output.map((chunk: any) => chunk.code ?? '')
      .join('\n') as string;
  };
  const [dev, release] = [await code('dev'), await code('build')];
  for (const name of ['noticeSvgText', 'watchSvgLoads', 'checkFile']) {
    assert.ok(dev.includes(name), name + ' is in a development bundle');
    assert.ok(!release.includes(name), name + ' is not in a release bundle');
  }
});

test.each([
  ['react', 'tsx'],
  ['octane', 'tsrx'],
])('bake migrate leaves SVG text in place and reports where it is: %s', (renderer, ext) => {
  const source = `import { Svg as Icon } from '@bake-native/${renderer}';
const ui = <Icon><path d="M0 0" />
  <text x="1">Mon <tspan>Tue</tspan></text>
</Icon>;`;
  const { code, flags } = migratePrimitives('App.' + ext, source);
  assert.doesNotMatch(code, /svg-text/);
  assert.match(code, /<text x="1">Mon <tspan>Tue<\/tspan><\/text>/);
  assert.equal(flags.length, 1, JSON.stringify(flags));
  assert.equal(flags[0].line, 3);
  assertRefusal(flags[0].message, 'flag');
});
