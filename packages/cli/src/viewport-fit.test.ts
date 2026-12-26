import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { manifestViewportFit, viewportFitError, viewportMeta } from './viewport-fit.ts';
import { webPage } from './web-page.ts';

const TODAY = '<meta name="viewport" content="width=device-width, initial-scale=1">';

describe('viewportFit', () => {
  test('takes auto and cover, and says what is wrong with the rest', () => {
    for (const value of [undefined, 'auto', 'cover']) assert.equal(viewportFitError(value), undefined);
    assert.match(viewportFitError('contain')!, /no 'contain'.*'auto'.*starts below the status bar/);
    for (const value of ['Cover', '', true, null, 1, { ios: 'cover' }])
      assert.match(viewportFitError(value)!, /viewportFit must be 'auto' or 'cover', received /);
  });

  test('only cover changes the page and the manifest', () => {
    for (const fit of [undefined, 'auto'] as const) {
      assert.equal(viewportMeta(fit), TODAY);
      for (const target of ['ios', 'android', 'mac', 'windows']) assert.deepEqual(manifestViewportFit(target, fit), {});
    }
    assert.equal(
      viewportMeta('cover'),
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    );
    for (const target of ['ios', 'android'])
      assert.deepEqual(manifestViewportFit(target, 'cover'), { viewportFit: 'cover' });
    for (const target of ['mac', 'windows']) assert.deepEqual(manifestViewportFit(target, 'cover'), {});
  });
});

describe('webPage', () => {
  test('is the page of bake build, unchanged without the key', () => {
    assert.equal(
      webPage({ entry: './web-entry.js', favicon: './favicon.png' }),
      `<!doctype html>
<html><head><meta charset="utf-8">${TODAY}<link rel="icon" type="image/png" href="./favicon.png"></head>
<body><div id="root"></div><script type="module" src="./web-entry.js"></script></body></html>
`,
    );
  });

  test('puts more of the head after the viewport, before the icon', () => {
    const page = webPage({ entry: '/e.js', viewportFit: 'cover', head: '<script>1</script>' });
    assert.match(page, /viewport-fit=cover"><script>1<\/script><link rel="icon" href="data:,"><\/head>/);
  });
});
