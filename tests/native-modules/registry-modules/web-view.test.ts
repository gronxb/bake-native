import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, test } from 'vitest';
import { readViewSpec } from '../../../packages/codegen/src/index.ts';
import {
  WebView,
  injectIntoHtml,
  isAllowedWebViewUri,
  resolveWebViewUri,
} from '../../../registry/modules/web-view/render.web.tsx';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const specPath = join(repo, 'registry/modules/web-view/WebView.native.ts');

describe('web-view registry view: spec, URI validation, HTML injection, and web renderer', () => {
  test('WebView.native.ts parses cleanly with readViewSpec', () => {
    const spec = readViewSpec(readFileSync(specPath, 'utf8'), 'WebView.native.ts');
    assert.equal(spec.name, 'WebView');
    assert.equal(spec.role, 'region');
    assert.equal(spec.interactive, true);
    assert.deepEqual(
      spec.props.map((p) => p.name).sort(),
      [
        'backgroundColor',
        'baseUrl',
        'evalId',
        'evalJs',
        'html',
        'injectedJavaScript',
        'injectedJavaScriptBeforeContentLoaded',
        'javaScriptEnabled',
        'uri',
      ],
    );
    assert.equal(spec.props.find((p) => p.name === 'javaScriptEnabled')?.default, true);
    assert.deepEqual(spec.events.map((e) => e.name).sort(), ['onError', 'onLoad', 'onMessage']);
  });

  test('isAllowedWebViewUri and resolveWebViewUri enforce fail-closed URL scheme policy', () => {
    for (const ok of [
      'https://bake-native.com',
      'http://127.0.0.1:5173/app',
      'HTTPS://DOCS.EXAMPLE.ORG/page?x=1',
      'about:blank',
      'ABOUT:BLANK',
      '/embedded/index.html',
    ]) {
      assert.equal(isAllowedWebViewUri(ok), true, `should allow ${ok}`);
      assert.deepEqual(resolveWebViewUri(ok), { uri: ok.trim(), blockedReason: null });
    }

    for (const bad of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'blob:https://example.com/id',
      'file:///etc/passwd',
      '//evil.example/hijack',
      'https://example.com/\nHeader',
    ]) {
      assert.equal(isAllowedWebViewUri(bad), false, `should block ${bad}`);
      const resolved = resolveWebViewUri(bad);
      assert.equal(resolved.uri, undefined);
      assert.ok(resolved.blockedReason, `should report blockedReason for ${bad}`);
    }

    assert.deepEqual(resolveWebViewUri(undefined), { uri: undefined, blockedReason: null });
    assert.deepEqual(resolveWebViewUri('   '), { uri: undefined, blockedReason: null });
  });

  test('injectIntoHtml injects bridge into <head> and respects javaScriptEnabled=false', () => {
    const withHead = injectIntoHtml('<html><HEAD lang="en"><title>T</title></HEAD><body>Hi</body></html>', 'window.X=1;');
    assert.ok(withHead.includes('<HEAD lang="en"><script>window.ReactNativeWebView='));
    assert.ok(withHead.includes('window.X=1;</script><title>T</title>'));

    const withoutHead = injectIntoHtml('<p>Hello</p>');
    assert.ok(withoutHead.startsWith('<script>window.ReactNativeWebView='));
    assert.ok(withoutHead.endsWith('<p>Hello</p>'));

    const disabled = injectIntoHtml('<html><head></head><body>No JS</body></html>', 'alert(1)', false);
    assert.equal(disabled, '<html><head></head><body>No JS</body></html>');
  });

  test('WebView web renderer enforces sandbox, safe src, srcDoc, and javaScriptEnabled=false', () => {
    const safeMarkup = renderToStaticMarkup(
      React.createElement(WebView, {
        uri: 'https://bake-native.com/docs',
        testID: 'wv-safe',
        title: 'Docs',
      }),
    );
    assert.ok(safeMarkup.includes('data-testid="wv-safe"'));
    assert.ok(safeMarkup.includes('title="Docs"'));
    assert.ok(safeMarkup.includes('src="https://bake-native.com/docs"'));
    assert.ok(safeMarkup.includes('sandbox="allow-scripts allow-same-origin"'));

    // Disallowed javascript: URI must never appear in iframe src
    const blockedMarkup = renderToStaticMarkup(
      React.createElement(WebView, {
        uri: 'javascript:alert(1)',
        testID: 'wv-blocked',
      }),
    );
    assert.ok(!blockedMarkup.includes('javascript:'), 'blocked URI must not render into src');
    assert.ok(!blockedMarkup.includes('src='), 'blocked URI must omit src attribute');

    // javaScriptEnabled={false} strips allow-scripts from sandbox and skips script injection
    const noJsMarkup = renderToStaticMarkup(
      React.createElement(WebView, {
        html: '<p>Static</p>',
        injectedJavaScriptBeforeContentLoaded: 'window.FAIL=true;',
        javaScriptEnabled: false,
      }),
    );
    assert.ok(noJsMarkup.includes('sandbox="allow-same-origin"'));
    assert.ok(!noJsMarkup.includes('allow-scripts'));
    assert.ok(!noJsMarkup.includes('ReactNativeWebView'));
    assert.ok(!noJsMarkup.includes('window.FAIL'));
  });
});
