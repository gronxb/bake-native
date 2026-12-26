// The cases of the `file:` readers (tests/conformance/file-address/cases.json) against the URL standard: an address
// that a host takes, and one that it writes, means what the WHATWG parser of Node says. A refused one is our own rule,
// so it only needs a reason.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { COPY, fileAddressCopy } from './file-address-copy.ts';

type Case = { os: 'posix' | 'windows'; address: string; insert?: [number, number]; path?: string; error?: string };
const file = new URL('../tests/conformance/file-address/cases.json', import.meta.url);
const { read, other, write }: { read: Case[]; other: string[]; write: (Case & { path: string })[] } = JSON.parse(readFileSync(file, 'utf8'));
for (const one of read)
  if (one.insert) {
    const [at, unit] = one.insert;
    one.address = one.address.slice(0, at) + String.fromCharCode(unit) + one.address.slice(at);
  }

/** WHATWG percent-decode: a `%` without two hex digits stays. */
function percentDecode(text: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hex = /^%([0-9a-f]{2})/i.exec(text.slice(i, i + 3))?.[1];
    if (hex) i += 2;
    bytes.push(hex ? Number.parseInt(hex, 16) : text.charCodeAt(i));
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
}

function standardPath({ os, address }: Case): string {
  const url = new URL(address);
  expect([url.protocol, url.host, url.search, url.hash], address).toEqual(['file:', '', '', '']);
  const path = percentDecode(url.pathname);
  return os === 'windows' ? path.slice(1).replaceAll('/', '\\') : path;
}

test('an address that is taken means what the URL standard says', () => {
  const taken = read.filter((one) => one.path !== undefined);
  expect(taken.length).toBeGreaterThan(80);
  for (const one of taken) expect(standardPath(one), JSON.stringify(one)).toBe(one.path);
});

test('every case has one result, and no case stands twice', () => {
  for (const one of read) expect((one.path === undefined) !== (one.error === undefined), JSON.stringify(one)).toBe(true);
  expect(new Set(read.map((one) => `${one.os} ${one.address}`)).size).toBe(read.length);
});

test('no other text is a file: address for the URL standard', () => {
  for (const text of other) expect(URL.canParse(text) && new URL(text).protocol === 'file:', JSON.stringify(text)).toBe(false);
});

test('an address that is written is the path again, and the URL parser changes nothing in it', () => {
  const written = write.filter((one) => one.address !== undefined);
  expect(written.length).toBeGreaterThan(25);
  for (const one of written) {
    const path = one.os === 'windows' ? one.path.replaceAll('/', '\\') : one.path;
    expect(standardPath(one), JSON.stringify(one)).toBe(path);
    expect(new URL(one.address).href).toBe(one.address);
    // A valid URL string of the standard: its URL code points and percent-encoded bytes. Its parser also keeps a `[`,
    // but Apple's URL and Java's URI do not take one.
    expect(one.address).toMatch(/^(?:[!$&'()*+,\-./0-9:;=?@A-Z_a-z~]|%[0-9A-F]{2})+$/);
  }
  for (const one of write) expect((one.address === undefined) !== (one.error === undefined), JSON.stringify(one)).toBe(true);
  expect(new Set(write.map((one) => `${one.os} ${one.path}`)).size).toBe(write.length);
});

test('every ASCII sign that is no URL code point stands in a path of the table, encoded', () => {
  const ascii = Array.from({ length: 0x7f - 0x20 }, (_, at) => String.fromCharCode(0x20 + at));
  const signs = ascii.filter((sign) => !/[!$&'()*+,\-./0-9:;=?@A-Z_a-z~]/.test(sign));
  expect(signs.join('')).toBe(' "#%<>[\\]^`{|}');
  // A `?` is a URL code point, but in a path it would start the query.
  for (const sign of [...signs, '?']) {
    const code = `%${sign.charCodeAt(0).toString(16).toUpperCase()}`;
    const rows = write.filter((one) => one.os === 'posix' && one.address && one.path.includes(sign));
    expect(rows.length, sign).toBeGreaterThan(0);
    for (const one of rows) expect(one.address.split(code).length, one.path).toBeGreaterThanOrEqual(one.path.split(sign).length);
  }
});

test('the desktop plugins of an app get the text of the core', () => {
  expect(readFileSync(COPY, 'utf8'), 'run node tools/file-address-copy.ts').toBe(fileAddressCopy());
});
