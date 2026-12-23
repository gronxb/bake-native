// #580: a network SVG with text is named once in a `bake dev` bundle, through a real session.
// `data:` URIs: packages/cli/test/svg-text.test.ts. In the browser: tests/e2e/svg-text/web.test.ts.
import assert from 'node:assert/strict';
import { onTestFinished, test, vi } from 'vitest';
import { createMockHost } from './mock-host.js';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/>${body}</svg>`;

/** A session as a dev or a release bundle has it: `__BAKE_DEV__` is a constant there. */
async function setUp(dev: boolean) {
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
  vi.resetModules();
  const { createSignalSession } = await import('./signal-driver.js');
  const host: any = createMockHost();
  const session: any = createSignalSession(host);
  onTestFinished(() => {
    session.dispose?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const apply = (commands: any[]) => session.applyBatch({ commands }, {}, () => {});
  let next = 1;
  return {
    fetched: () => fetch.mock.calls.map(([url]) => url.slice('https://a.test/'.length)),
    said: () => warn.mock.calls.map(([message]) => String(message)),
    image(file: string) {
      const id = next++;
      apply([
        { op: 'create', id, type: 'bake-image', props: { src: 'https://a.test/' + file } },
        { op: 'insert', id, parent: null },
      ]);
      return id;
    },
    source: (id: number, file: string) => apply([{ op: 'update', id, props: { src: 'https://a.test/' + file } }]),
    handlers: (id: number) => session.getHandle(id).handlers,
    async event(id: number, type: string) {
      session.dispatchFromNative({ dispatchEvent() {} }, () => null, null, session.getHandle(id)._key, type, 0, '');
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
  };
}

test('a release bundle downloads nothing and asks for no load event', async () => {
  const page = await setUp(false);
  const id = page.image('mon.svg');
  assert.equal(page.handlers(id), 0);
  await page.event(id, 'load');
  assert.deepEqual([page.fetched(), page.said()], [[], []]);
});

test('a file is read again only after its image has loaded, so an address that works once stays usable', async () => {
  const page = await setUp(true);
  const id = page.image('mon.svg');
  assert.notEqual(page.handlers(id), 0, 'the host reports the load');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(page.fetched(), []);
  await page.event(id, 'load');
  assert.deepEqual(page.fetched(), ['mon.svg']);
  assert.equal(page.said().length, 1);
});

test('a failed image is not read again', async () => {
  const page = await setUp(true);
  await page.event(page.image('mon.svg'), 'error');
  assert.deepEqual(page.fetched(), []);
});

test('a source replaced before its event is not read, because the event could be of the old one', async () => {
  const page = await setUp(true);
  const id = page.image('title.svg');
  page.source(id, 'mon.svg');
  await page.event(id, 'load');
  await page.event(id, 'load');
  assert.deepEqual(page.fetched(), []);
  // One that was replaced after its event is.
  page.source(id, 'avatar');
  await page.event(id, 'load');
  assert.deepEqual(page.fetched(), ['avatar']);
});

test('each network SVG with text is named once', async () => {
  const page = await setUp(true);
  const files = ['mon.svg', 'mon.svg', 'avatar', 'title.svg', 'page.svg', 'missing.svg', 'photo.png?w=2', 'photo.JPG'];
  for (const file of files) await page.event(page.image(file), 'load');
  assert.deepEqual(page.fetched(), ['mon.svg', 'avatar', 'title.svg', 'page.svg', 'missing.svg']);
  assert.equal(page.said().length, 2, page.said().join('\n'));
  for (const [i, name] of ['mon.svg', 'avatar'].entries()) {
    assert.ok(page.said()[i].includes('https://a.test/' + name), page.said()[i]);
    assert.match(page.said()[i], /`Text` over the SVG/);
  }
});
