import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parseSync } from '@tsrx/oxc/parser';
import { describe, test } from 'vitest';
import { checkStylesheets, type OutsideCss, type StylesheetCheck } from '../src/css/check.ts';
import { lowerCss } from '../src/css/lower.ts';
import { mayRegisterStylesheet, stylesheetLinks } from '../src/css/runtime-stylesheet.ts';
import { composedRule, sheetOrigin, type BundledSheet } from '../src/css/sheet-origin.ts';
import { markSource } from '../src/css/utils.ts';

const postcss = createRequire(import.meta.resolve('vite'))('postcss');
const file = (name: string) => resolve('/app/src', name);

/** Bundles `parts` with a source map, each as if it was written in its file `from`. */
function bundle(name: string, parts: { from: string; css: string }[]): BundledSheet {
  const root = postcss.root();
  for (const { from, css } of parts) root.append(postcss.parse(css, { from: file(from) }).nodes);
  const { css, map } = root.toResult({ to: file(name), map: { inline: false, annotation: false } });
  const json = map.toJSON();
  return {
    name: `src/${name}`,
    path: file(name),
    css,
    map: { mappings: json.mappings, sources: json.sources.map((s: string) => resolve('/app/src', s)) },
  };
}
const reader = (files: Record<string, string>) => (path: string) =>
  Object.entries(files).find(([name]) => file(name) === path)?.[1];

describe('sheetOrigin', () => {
  test('a rule of an imported file is where that file has it', () => {
    const files = { 'a.css': `@import './b.css';\n.a { color: red; }\n`, 'b.css': `\n\n.b { width: 1px; }\n` };
    const sheet = bundle('a.css', [
      { from: 'b.css', css: files['b.css'] },
      { from: 'a.css', css: files['a.css'].split('\n').slice(1).join('\n') },
    ]);
    const line = sheet.css.split('\n').findIndex((l) => l.includes('width')) + 1;
    const column = sheet.css.split('\n')[line - 1].indexOf('width') + 1;
    assert.deepEqual(sheetOrigin(sheet, reader(files))(line, column), { path: file('b.css'), line: 3, column });
  });

  test('without a source map the sheet is its own source, line by line', () => {
    const css = '.a { color: red; }\n.b { background: url("asset://1"); }\n.c { width: 1px; }';
    const sheet = { name: 'src/a.css', path: file('a.css'), css };
    const at = sheetOrigin(sheet, reader({ 'a.css': '.a { color: red; }\n.b { background: url(./x.png); }\n.d {}' }));
    assert.deepEqual(at(1, 6), { path: file('a.css'), line: 1, column: 6 });
    assert.deepEqual(at(2, 6), { path: file('a.css'), line: 2, column: 6 });
    assert.equal(at(3, 6), null);
  });

  test('a position below the start of a node counts its lines', () => {
    const css = '\n.a,\n.b:hover {\n  color: red;\n}\n';
    const sheet = bundle('a.css', [{ from: 'a.css', css }]);
    const line = sheet.css.split('\n').findIndex((l) => l.startsWith('.b')) + 1;
    assert.deepEqual(sheetOrigin(sheet, reader({ 'a.css': css }))(line, 3), {
      path: file('a.css'),
      line: 3,
      column: 3,
    });
  });

  test('CSS that stands for an at-rule, or has no source, is generated', () => {
    const files = { 'a.css': '@tailwind utilities;\n' };
    const rule = postcss.parse('.x { width: 1px; }').first;
    const directive = postcss.parse(files['a.css'], { from: file('a.css') }).first;
    rule.walk((node: any) => (node.source = directive.source));
    rule.source = directive.source;
    const root = postcss.root({ nodes: [rule] });
    const { css, map } = root.toResult({ to: file('a.css'), map: { inline: false, annotation: false } });
    const { mappings } = map.toJSON();
    const sheet = { name: 'src/a.css', path: file('a.css'), css };
    const at = (source: string) => sheetOrigin({ ...sheet, map: { mappings, sources: [source] } }, reader(files))(1, 6);
    assert.equal(at(file('a.css')), null);
    assert.equal(at('\0<no source>'), null);
    assert.equal(at(file('gone.css')), null);
  });
});

describe('composedRule', () => {
  const sheet = { name: 'src/a.module.css', path: file('a.module.css'), css: '' };
  const find = (files: Record<string, string>, selector: string, prop?: string) =>
    composedRule(postcss, sheet, { selector, prop }, reader(files));

  test('finds the rule by class and property, through other files', () => {
    const files = {
      'a.module.css': `.a { composes: chip from './b.css'; }\n.b { composes: tag from "./c.css"; }`,
      'b.css': '.chip { color: red; }',
      'c.css': `.tag { composes: base from './d.css'; }`,
      'd.css': '\n.base { color: red; }\n.base { width: 1px; }',
    };
    assert.deepEqual(find(files, '._chip_1x_1', 'color'), {
      at: { path: sheet.path, line: 1, column: 6 },
      from: file('b.css'),
      line: 1,
    });
    assert.deepEqual(find(files, '._base_1x_2', 'width'), {
      at: { path: sheet.path, line: 2, column: 6 },
      from: file('d.css'),
      line: 3,
    });
    assert.equal(find(files, '._other_1x_1', 'color'), null);
  });

  test('names the only file when its class is not found, and ends in a cycle', () => {
    const files = {
      'a.module.css': `.a { composes: chip from './b.css'; }`,
      'b.css': `.x { composes: a from './a.module.css'; }`,
    };
    assert.deepEqual(find(files, '.q'), { at: { path: sheet.path, line: 1, column: 6 }, from: file('b.css') });
    assert.equal(find({ 'a.module.css': '.a { composes: b; }\n.b { width: 1px; }' }, '.b'), null);
  });
});

describe('checkStylesheets', () => {
  /** Refuses `bad`, and `var(--x)` when a source sets `--x: bad`. */
  const lint = (sources: OutsideCss[]) => {
    const set = sources.some((s) => /--x:\s*bad/.test(s.css));
    return sources.flatMap((s) =>
      s.css.split('\n').flatMap((text, i) => {
        const at = text.search(set ? /\bwidth: (?:bad|var\(--x\))/ : /\bwidth: bad/);
        return at < 0
          ? []
          : [{ file: s.file, line: s.line + i, column: at + 1, id: 'bad', kind: 'value', message: 'Bad.' }];
      }),
    );
  };
  const run = (files: Record<string, string>, more: Partial<StylesheetCheck> = {}) =>
    check(files, more).map((d) => `${d.file}:${d.line}`);
  const check = (files: Record<string, string>, more: Partial<StylesheetCheck> = {}) => {
    const sheets = Object.entries(files).map(([name, css]) => bundle(name, [{ from: name, css }]));
    return checkStylesheets({
      postcss,
      marked: sheets.map((s) => markSource(s.name, s.css)).join('\n'),
      sheets,
      outside: [],
      lower: (css, variables) =>
        lowerCss(postcss, css, {
          lint: (text) =>
            lint([{ file: 'app.css', line: 1, css: text }, ...variables]).filter((d) => d.file === 'app.css'),
        }) as any,
      lint,
      read: reader(files),
      display: (path) => path.replaceAll('\\', '/').replace(/^.*\/app\//, ''),
      use: () => null,
      ...more,
    }).findings;
  };

  // The same rule with and without a layer: a layer makes the stylesheet go through lowering.
  for (const layer of ['', '@layer app;\n'])
    describe(layer ? 'a stylesheet that is lowered' : 'a stylesheet that is not', () => {
      const line = layer ? 2 : 1;
      test('a finding is at its line', () => {
        assert.deepEqual(run({ 'a.css': `${layer}.a { width: bad; }`, 'b.css': '.b { width: 1px; }' }), [
          `src/a.css:${line}`,
        ]);
      });
      test('a declaration that does not ship is reported, once', () => {
        const files = { 'a.css': `${layer}.a { width: bad; }` };
        assert.deepEqual(run(files, { marked: markSource('src/a.css', `${layer}.a { color: red; }`) }), [
          `src/a.css:${line}`,
        ]);
        assert.deepEqual(run(files, { marked: `${layer}.a { width: bad; }` }), [`src/a.css:${line}`]);
      });
      test('a declaration only the shipped stylesheet has is reported', () => {
        assert.deepEqual(run({ 'a.css': `${layer}.a { color: red; }` }, { marked: `${layer}.z { width: bad; }` }), [
          'app.css:1',
        ]);
      });
      test("a later plugin's rule is reported next to a rule of the app that breaks the same rule", () => {
        const files = { 'a.css': `${layer}.a { width: bad; }` };
        const shipped = `${layer}.a { width: bad; }\n.z { width: bad; }`;
        assert.deepEqual(run(files, { marked: shipped }), [`src/a.css:${line}`, `app.css:${layer ? 1 : 2}`]);
      });
      test('a rule a minifier merged or rewrote is reported once', () => {
        const files = { 'a.css': `${layer}.a > .b { width: bad; }\n.c { width: bad; }` };
        assert.deepEqual(run(files, { marked: `${layer}.a>.b,.c { width: bad; }` }), [
          `src/a.css:${line}`,
          `src/a.css:${line + 1}`,
        ]);
      });
      test('a variable is known in the stylesheet and outside it', () => {
        const outside = (css: string) => ({ outside: [{ file: 'src/App.tsrx', line: 7, css }] });
        assert.deepEqual(run({ 'a.css': `${layer}.a { width: var(--x); }` }, outside(':root { --x: bad; }')), [
          `src/a.css:${line}`,
        ]);
        assert.deepEqual(run({ 'a.css': `${layer}:root { --x: bad; }` }, outside('x { width: var(--x); }')), [
          'src/App.tsrx:7',
        ]);
      });
    });
});

describe('stylesheetLinks', () => {
  const uses = (code: string) =>
    mayRegisterStylesheet(code)
      ? stylesheetLinks(parseSync('a.js', code).program).uses.map(
          (u) => `${u.subject} < ${u.from.name} of ${u.from.source}`,
        )
      : [];
  const RENDERER = '@bake-native/octane/renderer';
  const RUNTIME = '@bake-native/core/host-runtime';
  const HOST = '@bake-native/core/host';
  const register = `registerUniversalStyles < registerUniversalStyles of ${RENDERER}`;
  const send = `sendStyles < sendStyles of ${RUNTIME}`;
  const add = `addStylesheet < createSignalSession of ${HOST}`;

  test.each([
    ['a renamed import', `import { registerUniversalStyles as add } from '${RENDERER}';`, [register]],
    ['a namespace', `import * as r from '${RENDERER}';\nr.registerUniversalStyles('x', []);`, [register]],
    ['a namespace, by string', `import * as r from '${RENDERER}';\nr['registerUniversalStyles']('x', []);`, [register]],
    ['a re-export', `export { registerUniversalStyles } from '${RENDERER}';`, [register]],
    ['import() destructured', `const { sendStyles } = await import('${RUNTIME}');`, [send]],
    ['import() assigned later', `let m;\nm = await import(\`${RUNTIME}\`);\nm.sendStyles('x', []);`, [send]],
    ['import().then(({ … }) => …)', `import('${RUNTIME}').then(({ sendStyles: s }) => s('x', []));`, [send]],
    ['import().then((m) => …)', `import('${RUNTIME}').then((m) => m.sendStyles('x', []));`, [send]],
    ['require()', `require('${RUNTIME}').sendStyles('x', []);`, [send]],
    ['a use before its declaration', `function f() { m.sendStyles(); }\nconst m = await import('${RUNTIME}');`, [send]],
    [
      'an import from a file of the app',
      `import { sendStyles } from './barrel.js';`,
      ['sendStyles < sendStyles of ./barrel.js'],
    ],
    [
      'a session',
      `import { createSignalSession } from '${HOST}';\nconst s = createSignalSession(bn);\ns['addStylesheet'](css);`,
      [add],
    ],
    [
      'a session, destructured',
      `import * as host from '${HOST}';\nconst { addStylesheet } = host.createSignalSession(bn);`,
      [add],
    ],
    [
      'a session of another file',
      `import { session } from './session.js';\nsession.addStylesheet(css);`,
      ['addStylesheet < session of ./session.js'],
    ],
    ['the host', `globalThis.__bn.stylesheet(css);`, ['stylesheet < __bn of null']],
    [
      'the host, kept in a variable',
      `const bn = globalThis.__bn;\nbn?.stylesheet(css);`,
      ['stylesheet < __bn of null'],
    ],
  ])('%s is followed', (_, code, expected) => assert.deepEqual(uses(code), expected));

  test.each([
    ['a name of the app', `import { View } from '@bake-native/react';\nfunction sendStyles() {}\nsendStyles();`],
    [
      'an object of the app next to a BakeNative import',
      `import { View } from '@bake-native/react';\nconst editor = new Editor();\neditor.addStylesheet(css);`,
    ],
    [
      'a parameter that hides the session',
      `import { createSignalSession } from '${HOST}';\nconst s = createSignalSession(bn);\nconst f = (s) => s.addStylesheet(css);`,
    ],
    [
      'a block that hides the session',
      `import { createSignalSession } from '${HOST}';\nconst s = createSignalSession(bn);\n{ const s = map(); s.addStylesheet(css); }`,
    ],
    ['a type import', `import type { sendStyles } from './types.ts';`],
    ['a local __bn', `function f(__bn) { __bn.stylesheet(css); }`],
    ['a value that refers to itself', `import '${HOST}';\nconst a = b.addStylesheet, b = a;`],
  ])('%s is not', (_, code) => {
    const { program } = parseSync('a.ts', code);
    assert.deepEqual(stylesheetLinks(program).uses, []);
  });

  test('what a file passes on: re-exports, imported names, sessions it made and export *', () => {
    const { exports, stars } = stylesheetLinks(
      parseSync(
        'a.js',
        `export * from './all.js';
export { a as b } from './named.js';
export * as ns from './ns.js';
import { c } from './c.js';
export { c as d };
import { createSignalSession } from '${HOST}';
export const session = createSignalSession(bn);
export default session;
export const own = 1;`,
      ).program,
    );
    assert.deepEqual(stars, ['./all.js']);
    assert.deepEqual(Object.fromEntries(exports), {
      b: { source: './named.js', name: 'a' },
      ns: { source: './ns.js', name: '*' },
      d: { source: './c.js', name: 'c' },
      session: { source: HOST, name: 'createSignalSession' },
      default: { source: HOST, name: 'createSignalSession' },
      own: null,
    });
  });
});
