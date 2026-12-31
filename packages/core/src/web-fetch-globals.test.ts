import { expect, test } from 'vitest';
import { defineMissing } from './web-fetch-globals.js';
import { installWebFetch } from './web-fetch.js';

const names = [
  'TextEncoder',
  'TextDecoder',
  'Blob',
  'File',
  'FormData',
  'FileReader',
  'Headers',
  'Request',
  'Response',
];

test('a global without a value is defined, and one of the host stays', () => {
  const [own, made] = [class {}, class {}];
  for (const name of [...names, 'fetch']) {
    const empty: Record<string, any> = {};
    defineMissing(empty)(name, made);
    const written = { value: made, writable: true, configurable: true, enumerable: false };
    expect(Object.getOwnPropertyDescriptor(empty, name), name).toEqual(written);
    const host = { [name]: own };
    defineMissing(host)(name, made);
    expect(host[name], name).toBe(own);
  }
  for (const name of names) {
    const g: Record<string, any> = { [name]: undefined };
    defineMissing(g)(name, made);
    expect(g[name], name).toBe(made);
  }
  expect(() => defineMissing({})('Bolb', made)).toThrow('Bolb');
});

test('`fetch()` is installed over names without a value, and leaves those of the host', () => {
  const Headers = class {};
  const g: Record<string, any> = Object.fromEntries(names.map((name) => [name, undefined]));
  g.Headers = Headers;
  installWebFetch(g, null);
  for (const name of names) expect(g[name], name).toBeTypeOf('function');
  expect(g.Headers).toBe(Headers);
  expect(new g.File(['a'], 'a.txt')).toBeInstanceOf(g.Blob);
});
