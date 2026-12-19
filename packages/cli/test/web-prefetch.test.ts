import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildWeb } from '../src/build-web.ts';

const reactApp = `
  import { useEffect } from 'react';
  import { View, Text } from '@bake-native/react';
  import { createRouter, route, RouterProvider } from '@bake-native/react-router';
  const router = createRouter([route('/first', {
    default: true,
    defaultSearch: { api: '' },
    component: ({ route }) => <First api={route.search.api} />,
  })]);
  export function App() { return <RouterProvider router={router} />; }
  function First({ api }) {
    useEffect(() => {
      fetch('/api/first');
      if (api) fetch(api + '/query', { method: 'POST', body: 'ok' });
    }, []);
    return <View><Text>Ready</Text></View>;
  }
`;

const octaneApp = `
  import { useEffect } from 'octane';
  import { View, Text } from '@bake-native/octane';
  export function App() @{
    useEffect(() => { fetch('/api/first'); }, []);
    <View><Text>Ready</Text></View>
  }
`;

for (const renderer of ['react', 'octane']) {
  test(`${renderer} web prefetch mounts View and Text and captures the first effect`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-prefetch-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(
      fileURLToPath(new URL('../../../node_modules', import.meta.url)),
      join(root, 'node_modules'),
      'junction',
    );
    mkdirSync(join(root, 'src'));
    const react = renderer === 'react';
    writeFileSync(join(root, 'src', react ? 'App.tsx' : 'App.tsrx'), react ? reactApp : octaneApp);
    const opts = {
      command: 'build',
      root,
      targets: ['web'],
      out: join(root, 'dist'),
      styles: [],
      locales: [],
      aotCheck: true,
    };
    const pre = await preflight(opts);
    assert.ok(pre.report.ok, JSON.stringify(pre.report));
    const result = await buildWeb({ ...opts, ...pre.opts }, pre.gen, pre.tools);
    assert.deepEqual(result.warnings ?? [], []);
    const html = readFileSync(result.entry, 'utf8');
    if (react) assert.ok(html.includes('"method":"POST","url":"${search:api}/query"'));
    assert.match(html, /"method":"GET","url":"\/api\/first"/);
  });
}
