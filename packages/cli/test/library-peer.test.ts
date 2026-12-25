import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { build } from 'vite';
import { buildNativeBundle } from '@bake-native/bundler-vite';
import { nativeMarkupIssues } from '../../compiler/src/fail-closed/support.ts';
import { lowerViews as reactViews } from '../../react/compiler/intrinsics.ts';
import { lowerViews as octaneViews } from '../../octane/compiler/lower-views.ts';
import { builtInViews } from '../src/build-plugins.ts';

const TARGETS = ['web', 'ios', 'android', 'macos', 'windows'];
const RENDERERS = [
  { name: 'react', file: 'label.tsx', lower: reactViews, wrap: (jsx: string) => `export const Label = () => ${jsx};` },
  {
    name: 'octane',
    file: 'label.tsrx',
    lower: octaneViews,
    wrap: (jsx: string) => `export function Label() @{ ${jsx} }`,
  },
];

/** A workspace with the app and one sibling package, linked the way a package manager links it. */
function workspace(renderer: (typeof RENDERERS)[number], jsx: string, manifest: object = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bake-peer-')));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'packages/app');
  const lib = join(dir, 'packages/label');
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  mkdirSync(lib, { recursive: true });
  symlinkSync(lib, join(root, 'node_modules/label'), 'junction');
  const code = renderer.wrap(jsx);
  const file = join(lib, renderer.file);
  const entry = join(root, 'entry.js');
  const peers = { [`@bake-native/${renderer.name}`]: '^0.12' };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'app', dependencies: peers }));
  writeFileSync(
    join(lib, 'package.json'),
    JSON.stringify({ name: '@acme/label', exports: './' + renderer.file, ...manifest }),
  );
  writeFileSync(file, code);
  writeFileSync(entry, "import { Label } from 'label'; console.log(Label);");
  const plugin = (target: string) =>
    builtInViews(target, renderer.lower, { root, renderer: renderer.name }, renderer.name === 'react');
  const lower = (target: string, id = file, source = code) => plugin(target).transform.handler(source, id);
  return { root, lib, file, entry, peers, code, plugin, lower };
}

for (const renderer of RENDERERS) {
  describe(renderer.name, () => {
    const peer = `@bake-native/${renderer.name}`;
    /** The error names the file and line, the package and the peer to add. */
    const named =
      (file: string, tag = 'text') =>
      (error: any) => {
        for (const part of [`${basename(file)}:1: `, `<${tag}>`, '"@acme/label"', `"${peer}"`, 'peerDependencies'])
          assert.ok(error.message.includes(part), `${part} is missing in: ${error.message}`);
        return true;
      };

    test('a sibling package without the peer is refused on every target', () => {
      const { lower, file } = workspace(renderer, '<text>Hello</text>');
      for (const target of TARGETS) assert.throws(() => lower(target), named(file), target);
    });

    test('the web build and the native build stop with the same error', async () => {
      const { root, entry, file, plugin } = workspace(renderer, '<text>Hello</text>');
      const web = build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [plugin('web')],
        build: { write: false, rolldownOptions: { input: entry } },
      });
      await assert.rejects(web, named(file));
      const native = buildNativeBundle(build, {
        root,
        entryFile: entry,
        rendererEntry: 'label',
        target: 'ios',
        isReact: renderer.name === 'react',
        hmr: false,
        plugins: [plugin('ios')],
        define: { __BAKE_TARGET__: '"ios"', 'process.env.NODE_ENV': '"production"' },
      });
      await assert.rejects(native, named(file));
    });

    test('the same package with the peer has its tag lowered', () => {
      const peerDependencies = { [peer]: '^0.12' };
      const { lower } = workspace(renderer, '<text>Hello</text>', { peerDependencies });
      for (const target of TARGETS) assert.doesNotMatch(lower(target)!.code, /<text\b/, target);
    });

    test('a dependency or the peer of another renderer is not enough', () => {
      for (const manifest of [
        { dependencies: { [peer]: '^0.12' } },
        { peerDependencies: { '@bake-native/other': '1' } },
      ]) {
        const { lower, file } = workspace(renderer, '<text>Hello</text>', manifest);
        assert.throws(() => lower('web'), named(file));
      }
    });

    test('every tag that HTML does not have is reported', () => {
      const tags = 'view text pressable image scroll-view list switch slider spinner modal webview custom'.split(' ');
      for (const tag of tags) {
        const { lower, file } = workspace(renderer, `<div><${tag} /></div>`);
        assert.throws(() => lower('web'), named(file, tag));
      }
    });

    test('HTML and SVG markup of a web package stays as it is', () => {
      for (const jsx of [
        '<div><input type="checkbox" /></div>',
        '<svg><text>Axis</text></svg>',
        '<svg><g>{[1].map(() => <text>Tick</text>)}</g></svg>',
        '<g><text>Tick</text></g>',
        '<text x={4} y={8}>Tick</text>',
        '<text textAnchor="middle">Tick</text>',
        '<image href="a.png" />',
        '<p>{"<text>"}</p>',
      ]) {
        const { lower, code } = workspace(renderer, jsx);
        assert.equal(lower('web')?.code ?? code, code, jsx);
      }
    });

    test('HTML inside foreignObject is outside the SVG again', () => {
      const { lower, file } = workspace(renderer, '<svg><foreignObject><text>Hello</text></foreignObject></svg>');
      assert.throws(() => lower('web'), named(file));
    });

    test('browser-only files, the app and the renderer itself are not checked', () => {
      const { lower, lib, root, code } = workspace(renderer, '<text>Hello</text>');
      const web = join(lib, renderer.file.replace('.', '.web.'));
      assert.equal(lower('web', web)?.code ?? code, code);
      const generated = join(root, '.bake', renderer.file);
      assert.doesNotThrow(() => lower('web', generated));
      const own = workspace(renderer, '<text>Hello</text>', { name: peer });
      assert.doesNotThrow(() => own.lower('web'));
    });
  });
}

test('compiled <text> outside an SVG names the missing peer, not an SVG', () => {
  for (const target of TARGETS.slice(1)) {
    const [finding] = nativeMarkupIssues('text', [], [], target);
    assert.equal(finding.id, 'element-unknown');
    assert.match(finding.message, /peerDependencies/);
    assert.doesNotMatch(finding.message, /over the SVG|inside <svg>|enclosing <svg>/);
    assert.match(nativeMarkupIssues('path', [], [], target)[0].message, /enclosing <svg>/);
  }
});
