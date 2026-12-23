// #580: a network SVG with text is named once in a `bake dev` bundle. `data:` URIs, through a real
// session: packages/cli/test/svg-text.test.ts.
import assert from 'node:assert/strict';
import { onTestFinished, test, vi } from 'vitest';
import { noticeSvgText } from './svg-text-notice.js';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/>${body}</svg>`;

function setUp(dev: boolean) {
  const files: Record<string, [string, string]> = {
    'https://a.test/mon.svg': ['image/svg+xml', svg('<text>Mon</text>')],
    'https://a.test/avatar': ['image/svg+xml; charset=utf-8', svg('<text>AB</text>')],
    'https://a.test/title.svg': ['image/svg+xml', svg('<title>text</title>')],
    'https://a.test/page.svg': ['text/html', '<svg><text>not an image</text></svg>'],
  };
  const fetch = vi.fn(async (url: string) => {
    if (!files[url]) throw new TypeError('offline');
    const [type, body] = files[url];
    return new Response(body, { headers: { 'content-type': type } });
  });
  vi.stubGlobal('__BAKE_DEV__', dev);
  vi.stubGlobal('fetch', fetch);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  return { fetch, said: () => warn.mock.calls.map(([message]) => String(message)) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a release bundle downloads nothing', async () => {
  const { fetch, said } = setUp(false);
  noticeSvgText('https://a.test/mon.svg');
  await settle();
  assert.equal(fetch.mock.calls.length, 0);
  assert.deepEqual(said(), []);
});

test('a development bundle names each network SVG with text once', async () => {
  const { fetch, said } = setUp(true);
  const urls = ['mon.svg', 'mon.svg', 'avatar', 'title.svg', 'page.svg', 'missing.svg', 'photo.png?w=2', 'photo.JPG'];
  for (const url of urls) noticeSvgText('https://a.test/' + url);
  noticeSvgText('./local.svg');
  await settle();
  assert.deepEqual(
    fetch.mock.calls.map(([url]) => url.slice('https://a.test/'.length)),
    ['mon.svg', 'avatar', 'title.svg', 'page.svg', 'missing.svg'],
  );
  assert.equal(said().length, 2, said().join('\n'));
  for (const [i, name] of ['mon.svg', 'avatar'].entries()) {
    assert.ok(said()[i].includes('https://a.test/' + name), said()[i]);
    assert.match(said()[i], /`Text` over the SVG/);
  }
});

test('a long data: URI is shortened', () => {
  const { said } = setUp(true);
  noticeSvgText('data:image/svg+xml,' + encodeURIComponent(svg('<text>' + 'a'.repeat(10_000) + '</text>')));
  assert.equal(said().length, 1);
  assert.ok(said()[0].length < 400, String(said()[0].length));
});
