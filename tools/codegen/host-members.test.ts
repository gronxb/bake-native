import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { files } from './host-members.ts';

test.each(Object.entries(files()))('%s is current', (path, text) => {
  const now = readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  expect(now, 'Run node tools/codegen/host-members.ts').toBe(text);
});

test('a module that core calls itself is not named', () => {
  for (const text of Object.values(files())) {
    expect(text).toContain('"Linking"');
    expect(text).not.toMatch(/BakeViews|WebSocket|BakeCloseRequest/);
  }
});
