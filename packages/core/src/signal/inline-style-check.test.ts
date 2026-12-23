import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { checkInlineStyle } from './inline-style-check.js';
import { validateInlineStyleEntry } from './inline-style-contract.js';
import { encodePropsStyles } from './style-keys.js';

const globals = globalThis as { __bn?: unknown };
afterEach(() => {
  delete globals.__bn;
});

/** A host whose CSS engine refuses the declarations of `refused`. Returns what it was asked. */
function host(...refused: string[]) {
  const asked: string[] = [];
  globals.__bn = {
    lintInlineStyle(css: string) {
      asked.push(css);
      return refused.includes(css) ? `\`${css}\` is not supported` : null;
    },
  };
  return asked;
}

test('the host reads text, negative and fractional numbers; a whole number from zero up needs no check', () => {
  const asked = host();
  for (const [key, value] of [
    ['width', 120],
    ['fontWeight', 700],
    ['flex', 1],
    ['backgroundColor', 0xff2563eb],
    ['marginHorizontal', -8],
    ['line-height', 1.5],
    ['borderTopWidth', 0.5],
    ['width', ' 50% '],
    ['display', 'none'],
  ] as const)
    checkInlineStyle(key, value);
  assert.deepEqual(asked, [
    'margin-left: -8px',
    'line-height: 1.5',
    'border-top-width: 0.5px',
    'width: 50%',
    'display: none',
  ]);
});

test('React Native values without a CSS form are not sent to the CSS engine', () => {
  const asked = host();
  checkInlineStyle('textAlign', 'auto');
  checkInlineStyle('pointerEvents', 'box-none');
  checkInlineStyle('flex', -1);
  checkInlineStyle('shadowRadius', 2.5);
  checkInlineStyle('width', null);
  assert.deepEqual(asked, []);
});

test('a declaration that passed is asked once per host, a refused one throws every time', () => {
  const asked = host('width: 12foo');
  checkInlineStyle('height', '50vh');
  checkInlineStyle('height', '50vh');
  for (let i = 0; i < 2; i++) {
    assert.throws(() => checkInlineStyle('width', '12foo'), {
      message: 'Invalid inline style `width: "12foo"`: `width: 12foo` is not supported',
    });
  }
  assert.deepEqual(asked, ['height: 50vh', 'width: 12foo', 'width: 12foo']);
  const next = host();
  checkInlineStyle('height', '50vh');
  assert.deepEqual(next, ['height: 50vh']);
});

test('the native encoder refuses a value that the numeric path would write without CSS text', () => {
  host('width: -8px', 'width: 120');
  assert.throws(() => encodePropsStyles({ style: { width: -8 } }, { checked: true }), /width: -8/);
  assert.throws(() => encodePropsStyles({ style: { width: '120' } }, { checked: true }), /width: "120"/);
  assert.throws(() => encodePropsStyles({ style: [{ height: 1 }, { width: -8 }] }, { checked: true }), /width: -8/);
  assert.doesNotThrow(() => encodePropsStyles({ style: { width: -8 } }, { checked: false }));
});

test('a value cannot end its declaration and start another', () => {
  for (const value of ['red; width: 9px', 'Inter;', 'a } b { c'])
    assert.equal(validateInlineStyleEntry('fontFamily', value)?.id, 'inline-style-value', value);
  assert.equal(validateInlineStyleEntry('fontFamily', '"a;b", serif'), null);
  assert.equal(validateInlineStyleEntry('backgroundImage', 'url(data:image/png;base64,AAAA)'), null);
});

test('a release bundle takes the check from the host that renders its first screen, and has none on a device', async () => {
  vi.stubGlobal('__BAKE_DEV__', false);
  vi.resetModules();
  try {
    const release = await import('./inline-style-check.js');
    const { createMockHost } = await import('./mock-host.js');
    globals.__bn = createMockHost({ lintInlineStyle: (css: string) => `\`${css}\` is refused` });
    assert.throws(
      () => release.checkInlineStyle('width', '12foo'),
      /inline style `width: "12foo"`: `width: 12foo` is refused/,
    );
    assert.throws(() => release.checkInlineStyle('width', {}), /inline style `width: /);
    release.checkInlineStyle('width', 120);
    globals.__bn = { lintInlineStyle: () => 'refused' };
    release.checkInlineStyle('width', '12foo');
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
