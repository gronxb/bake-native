import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { customViewBindings } from './views.js';
import { webViewProps, webViewSpec } from './web-view.js';

test('WebView maps one public URL and load callback through the registered host', () => {
  const onLoad = vi.fn();
  const onMessage = vi.fn();
  const uri = 'https://example.com';
  const view = webViewProps({ uri, onLoad, onMessage, javaScriptEnabled: false });
  assert.equal(view.sourceUrl, uri);
  assert.equal(view.onLoadEnd, onLoad);
  const { customPayload, onCustomEvent } = customViewBindings(webViewSpec)(view);
  assert.deepEqual(JSON.parse(JSON.stringify(customPayload)), { uri, javaScriptEnabled: false });
  onCustomEvent({ type: 'message', detail: { data: 'ready' } });
  assert.deepEqual(onMessage.mock.calls, [['ready']]);
  assert.equal(onLoad.mock.calls.length, 0);
  onCustomEvent({ type: 'load' });
  assert.equal(onLoad.mock.calls.length, 1);
});
