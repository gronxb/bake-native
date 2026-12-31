import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, test, vi } from 'vitest';
import { Window } from './index.js';

afterEach(() => vi.unstubAllGlobals());

test('the overlay row keeps the caption controls clear and preserves its children', () => {
  for (const os of ['macos', 'windows', 'web']) {
    vi.stubGlobal('__bnPlatform', os);
    const html = renderToStaticMarkup(
      h(
        Window.TitleBar,
        { testID: 'bar', className: 'dark', style: { height: 20, backgroundColor: 'black' } },
        h(Window.TitleBar.Leading, null, 'Back'),
        h(Window.TitleBar.Center, null, 'Workspace'),
        h(Window.TitleBar.Trailing, null, 'Panels'),
      ),
    );
    assert.match(html, /data-testid="bar"/);
    assert.match(html, /class="[^"]*dark/);
    assert.match(html, /background-color:black/);
    assert.match(html, /height:34px/);
    assert.match(html, /Back.*justify-content:center.*Workspace.*Panels/);
    assert.equal(html.includes('padding-left:76px'), os === 'macos');
    assert.equal(html.includes('padding-right:138px'), os === 'windows');
  }
});
