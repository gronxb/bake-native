import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { EMPTY_FAVICON, faviconLink, webIconPath, withFavicon } from './web-favicon.ts';

const PAGE = '<!doctype html>\n<html><head><meta charset="utf-8"></head><body></body></html>';

test('webIconPath resolves app.icon against the config folder, else undefined', () => {
  const file = resolve('/apps/demo/bake.config.ts');
  assert.equal(webIconPath({ file, config: { app: { icon: './assets/icon.png' } } }), resolve('/apps/demo/assets/icon.png'));
  assert.equal(webIconPath({ file, config: { app: {} } }), undefined);
  assert.equal(webIconPath({ file, config: {} }), undefined);
  assert.equal(webIconPath(null), undefined);
  assert.equal(webIconPath(undefined), undefined);
});

test('faviconLink links the icon, or an empty favicon that makes no request', () => {
  assert.equal(faviconLink('./favicon.png'), '<link rel="icon" type="image/png" href="./favicon.png">');
  assert.equal(faviconLink('/a"b<c&.png'), '<link rel="icon" type="image/png" href="/a&quot;b&lt;c&amp;.png">');
  assert.equal(faviconLink(), `<link rel="icon" href="${EMPTY_FAVICON}">`);
  assert.equal(EMPTY_FAVICON, 'data:,');
});

test('withFavicon puts one link at the end of <head>', () => {
  assert.equal(
    withFavicon(PAGE, '/__bake/favicon.png'),
    '<!doctype html>\n<html><head><meta charset="utf-8"><link rel="icon" type="image/png" href="/__bake/favicon.png"></head><body></body></html>',
  );
  assert.match(withFavicon(PAGE.replace('</head>', '</HEAD >')), /<link rel="icon" href="data:,"><\/HEAD >/);
  // A page that names its own icon keeps it.
  for (const own of ['<link rel="icon" href="/mine.svg">', "<link href='/x.ico' rel='shortcut icon'>", '<link rel=icon href=x>']) {
    const page = PAGE.replace('</head>', own + '</head>');
    assert.equal(withFavicon(page, '/__bake/favicon.png'), page);
  }
  // Not an icon link: a favicon is still added.
  assert.match(withFavicon(PAGE.replace('</head>', '<link rel="apple-touch-icon" href="a.png"></head>')), /rel="icon"/);
  assert.throws(() => withFavicon('<p>no head</p>'), /no <\/head>/);
});
