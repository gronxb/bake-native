// The names a style object takes, against the CSS engine itself (bake-css-lint).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, test, vi } from 'vitest';
import { nativeTool } from '../../../cli/src/toolchain.ts';
import { BAKE_CSS_SUPPORTED_PROPS } from './bake-css-props.js';
import { createMockHost } from './mock-host.js';

const tool = nativeTool('bake-css-lint');
/** What the engine says to each declaration, as `__bn.lintInlineStyle` does on a device. */
function lint(declarations: string[]) {
  const input = declarations.map((css, i) => ({ file: String(i), line: 1, css: `x { ${css} }` }));
  const said = new Map<string, string>();
  for (const { file, message } of JSON.parse(
    execFileSync(tool, { input: JSON.stringify(input), encoding: 'utf8' }),
  ) as { file: string; message: string }[])
    said.set(declarations[Number(file)], message);
  return said;
}
const camel = (prop: string) => prop.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const names = [...BAKE_CSS_SUPPORTED_PROPS].map(camel);
const refused = [
  'backfaceVisibility',
  'textDecorationColor',
  'maskImage',
  'verticalAlign',
  'userSelect',
  'unknown',
  'constructor',
];
/** The parser reads these, and the engine has no container queries. */
const elsewhere = ['containerType', 'containerName', 'container'];
const notCss = ['borderCurve', 'resizeMode', 'translateX', '__proto__', '0', '-', 'a:b', 'a;b'];

async function release(target: string) {
  vi.resetModules();
  vi.stubGlobal('__BAKE_DEV__', false);
  vi.stubGlobal('__BAKE_TARGET__', target);
  const warned: string[] = [];
  vi.stubGlobal('__bakeReportWarning', ({ message }: { message: string }) => warned.push(message));
  return { warned, ...(await import('./style-names.js')) };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('a release app', () => {
  test('takes every property of the engine without a word, and asks once for each', async () => {
    const said = lint([...BAKE_CSS_SUPPORTED_PROPS].flatMap((prop) => [`${prop}: unset`, `${prop}: none`]));
    const asked: string[] = [];
    const { takesStyleName, warned } = await release('ios');
    vi.stubGlobal('__bn', { lintInlineStyle: (css: string) => (asked.push(css), said.get(css) ?? null) });
    for (const name of [...names, ...names]) assert.equal(takesStyleName(name), true, name);
    assert.deepEqual(warned, []);
    // All but `fontFamily` and `textDecoration`, which style.js has a rule for.
    assert.equal(asked.length, names.length - 2);
  });

  test('drops every other name with one warning', async () => {
    const said = lint(refused.map((name) => `${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: unset`));
    assert.equal(said.size, refused.length);
    const { takesStyleName, warned } = await release('android');
    vi.stubGlobal('__bn', { lintInlineStyle: (css: string) => said.get(css) ?? null });
    const all = [...refused, ...elsewhere, ...notCss];
    for (const name of [...all, ...all]) assert.equal(takesStyleName(name), false, name);
    assert.deepEqual(
      warned.map((message) => /^The style property "(.*?)" has no effect: ./.exec(message)?.[1]),
      all,
    );
  });

  test('remembers nothing before there is an engine to ask', async () => {
    const { takesStyleName, warned } = await release('ios');
    assert.equal(takesStyleName('unknown'), true);
    vi.stubGlobal('__bn', { lintInlineStyle: () => 'no such property' });
    assert.equal(takesStyleName('unknown'), false);
    assert.equal(warned.length, 1);
  });

  test('drops no name while the build renders the first screen, so that the build refuses it', async () => {
    const { takesStyleName, warned } = await release('ios');
    const asked: string[] = [];
    vi.stubGlobal('__bn', createMockHost({ lintInlineStyle: (css: string) => (asked.push(css), 'no such property') }));
    for (const name of refused) assert.equal(takesStyleName(name), true, name);
    assert.deepEqual([asked, warned], [[], []]);
  });

  test('asks the browser on the web, and nobody on a server', async () => {
    const { takesStyleName, warned } = await release('web');
    assert.equal(takesStyleName('someName'), true);
    vi.resetModules();
    const again = await release('web');
    vi.stubGlobal('CSS', { supports: (prop: string) => prop !== 'some-name' });
    assert.equal(again.takesStyleName('boxShadow'), true);
    // The name goes to the browser all the same.
    for (let i = 0; i < 2; i++) assert.equal(again.takesStyleName('someName'), true);
    assert.deepEqual(warned, []);
    assert.deepEqual(again.warned, ['The style property "someName" has no effect: the browser does not know it']);
  });
});

test('a development bundle takes the same names, without the engine', async () => {
  const { takesStyleName } = await import('./style-names.js');
  for (const name of names) assert.equal(takesStyleName(name), true, name);
  for (const name of [...refused, ...elsewhere, ...notCss]) assert.equal(takesStyleName(name), false, name);
});
