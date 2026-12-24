// pnpm exec vitest run packages/cli/test/octane-hook-prefetch.test.ts
//
// The web build runs the first screen on the native runtime to find what it fetches. A hook in a
// plain module takes part in that run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildWeb } from '../src/build-web.ts';
import { createTempProject } from './dev-bundle.ts';

test('the web build prefetches what a hook in a plain module fetches', { timeout: 120_000 }, async () => {
  const { root } = createTempProject({
    'src/App.tsrx': `import { useFirst } from './first';
export function App() @{
  <text>{useFirst()}</text>
}
`,
    'src/first.ts': `import { useEffect, useState } from 'octane';
export function useFirst(): string {
  const [text] = useState('ready');
  useEffect(() => {
    fetch('/api/first');
  }, []);
  return text;
}
`,
  });
  const options = {
    command: 'build',
    root,
    out: join(root, 'dist'),
    targets: ['web'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
  };
  const pre = await preflight(options);
  const { warnings } = await buildWeb({ ...options, ...pre.opts }, pre.gen, pre.tools);
  assert.deepEqual(warnings ?? [], []);
  assert.match(readFileSync(join(root, 'dist/web/index.html'), 'utf8'), /"\/api\/first"/);
});
