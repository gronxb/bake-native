import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { createDevToolsServer } from '../../cli/src/devtools/cdp-server.ts';
import {
  discoverRozenitePlugins,
  pluginRozenite,
  renderNativeRozenitePreamble,
  renderRozeniteEmbedderScript,
  renderWebRozenitePreamble,
  resolvePluginAssetPath,
  toDevToolsViewId,
} from '../src/index.js';

function makeProjectWithRozenitePlugins() {
  const root = mkdtempSync(join(tmpdir(), 'bake-plugin-rozenite-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'demo-rozenite-app',
      dependencies: {
        '@rozenite/controls-plugin': '1.0.0',
        '@rozenite/network-activity': '1.0.0',
        'not-a-plugin': '1.0.0',
      },
    }),
  );

  for (const [pkgName, panelName] of [
    ['@rozenite/controls-plugin', 'Controls'],
    ['@rozenite/network-activity', 'Network Activity'],
  ]) {
    const dir = join(root, 'node_modules', ...pkgName.split('/'));
    mkdirSync(join(dir, 'dist', 'panels'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkgName, version: '1.0.0' }));
    writeFileSync(
      join(dir, 'dist', 'rozenite.json'),
      JSON.stringify({ name: pkgName, panels: [{ name: panelName, source: './panels/index.html' }] }),
    );
    writeFileSync(join(dir, 'dist', 'panels', 'index.html'), `<h1>${panelName}</h1>`);
    writeFileSync(join(dir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_DIST');
  }

  const otherDir = join(root, 'node_modules', 'not-a-plugin');
  mkdirSync(otherDir, { recursive: true });
  writeFileSync(join(otherDir, 'package.json'), JSON.stringify({ name: 'not-a-plugin', version: '1.0.0' }));
  return root;
}

describe('@bake-native/plugin-rozenite', () => {
  test('sanitizes scoped package slugs to Chromium ViewManager extended kebab-case IDs', () => {
    const EXTENDED_KEBAB = /^([a-z0-9]+(?:-[a-z0-9]+)*\.)*[a-z0-9]+(?:-[a-z0-9]+)*$/;
    for (const [slug, idx] of [
      ['@rozenite_controls-plugin', 0],
      ['@my-org_Weird__Plugin.v2', 1],
      ['___', 2],
    ] as const) {
      const id = toDevToolsViewId(slug, idx);
      assert.match(id, EXTENDED_KEBAB, `${slug} -> ${id} must satisfy Chromium isExtendedKebabCase`);
    }
  });

  test('auto-discovers installed Rozenite plugins, respects include/exclude, and blocks path traversal', () => {
    const root = makeProjectWithRozenitePlugins();
    const all = discoverRozenitePlugins(root);
    assert.equal(all.length, 2);
    assert.deepEqual(
      all.map((p) => p.name),
      ['@rozenite/controls-plugin', '@rozenite/network-activity'],
    );

    const onlyOne = discoverRozenitePlugins(root, { include: ['@rozenite/controls-plugin'] });
    assert.equal(onlyOne.length, 1);

    const excluded = discoverRozenitePlugins(root, { exclude: ['@rozenite/network-activity'] });
    assert.equal(excluded.length, 1);

    const dist = all[0].distDir;
    assert.ok(resolvePluginAssetPath(dist, 'panels/index.html')?.endsWith('index.html'));
    assert.equal(resolvePluginAssetPath(dist, '../secret.txt'), null);
    assert.equal(resolvePluginAssetPath(dist, '%2e%2e/secret.txt'), null);
    assert.equal(resolvePluginAssetPath(dist, '/etc/passwd'), null);
    assert.equal(resolvePluginAssetPath(dist, 'C:/Windows/win.ini'), null);
  });

  test('renders embedder script for sidebar vs tabs display and preambles without hardcoded host state', () => {
    const panels = [
      {
        pluginName: '@rozenite/controls-plugin',
        pluginSlug: '@rozenite_controls-plugin',
        panelName: 'Controls',
        viewId: toDevToolsViewId('@rozenite_controls-plugin', 0),
        url: '/rozenite/plugins/@rozenite_controls-plugin/panels/index.html',
      },
    ];
    const tabsScript = renderRozeniteEmbedderScript({ mountPath: '/devtools', panels, pluginDisplay: 'tabs' });
    assert.match(tabsScript, /registerViewExtension/);
    assert.match(tabsScript, /rozenite-plugin-rozenite-controls-plugin-0/);
    assert.match(tabsScript, /ExecutionContextCreated/);

    const sidebarScript = renderRozeniteEmbedderScript({
      mountPath: '/devtools',
      panels,
      pluginDisplay: 'sidebar',
      destroyOnDetachPlugins: ['@rozenite/controls-plugin'],
    });
    assert.match(sidebarScript, /id: 'rozenite'/);
    assert.match(sidebarScript, /DESTROY_ON_DETACH/);

    assert.match(renderNativeRozenitePreamble(), /__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__/);
    assert.match(renderNativeRozenitePreamble(), /__bakeDevBridge\.emitBinding/);
    assert.match(renderWebRozenitePreamble(), /__ROZENITE_WEB__/);
    assert.match(renderWebRozenitePreamble(), /__bakeDevEmitBinding/);
  });

  test('pluginRozenite() integrates cleanly with createDevToolsServer over BakePlugin.configureDevTools', async () => {
    const root = makeProjectWithRozenitePlugins();
    const server = await createDevToolsServer({
      projectRoot: root,
      port: 0,
      targets: ['ios'],
      plugins: [pluginRozenite({ pluginDisplay: 'tabs' })],
    });
    onTestFinished(() => server.close());

    assert.deepEqual(server.pluginNames, ['bake:plugin-rozenite']);
    assert.match(server.nativeDevPreamble(), /__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__/);
    assert.match(server.webDevPreamble(), /__ROZENITE_WEB__/);
    assert.ok(server.devOnlyModulePatterns().some((r) => r.test('/node_modules/@rozenite/plugin-bridge/index.js')));

    const cfgRes = await fetch(`${server.baseUrl}/rozenite/app/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.deepEqual(cfg.installedPlugins, ['@rozenite/controls-plugin', '@rozenite/network-activity']);

    const panelRes = await fetch(`${server.baseUrl}/rozenite/plugins/@rozenite_controls-plugin/panels/index.html`);
    assert.equal(panelRes.status, 200);
    assert.match(await panelRes.text(), /<h1>Controls<\/h1>/);

    const traversal = await fetch(`${server.baseUrl}/rozenite/plugins/@rozenite_controls-plugin/..%2fsecret.txt`);
    assert.equal(traversal.status, 403);
    assert.doesNotMatch(await traversal.text(), /TOP_SECRET/);

    const embedder = await fetch(`${server.baseUrl}/devtools/embedder-static/embedderScript.js`);
    assert.equal(embedder.status, 200);
    const embedderText = await embedder.text();
    assert.match(embedderText, /rozenite-plugin-rozenite-controls-plugin-0/);
    assert.match(embedderText, /rozenite-plugin-rozenite-network-activity-1/);
  });

  test('pluginRozenite({ enabled: false }) is a complete no-op', async () => {
    const root = makeProjectWithRozenitePlugins();
    const server = await createDevToolsServer({
      projectRoot: root,
      port: 0,
      targets: ['ios'],
      plugins: [pluginRozenite({ enabled: false })],
    });
    onTestFinished(() => server.close());

    assert.equal(server.nativeDevPreamble(), '');
    assert.equal(server.webDevPreamble(), '');
    const cfgRes = await fetch(`${server.baseUrl}/rozenite/app/config`);
    assert.equal(cfgRes.status, 404);
  });
});
