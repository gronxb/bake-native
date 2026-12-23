import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { repo } from './licenses.ts';
import { logoComponents, siteInventory } from './site-notices.ts';

const publicDir = join(repo, 'docs/public');
const inter = join(repo, 'docs/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');

test('the logos are the files their entries name', () => {
  expect(logoComponents(publicDir).problems).toEqual([]);
  const other = mkdtempSync(join(tmpdir(), 'site-notices-'));
  try {
    cpSync(join(publicDir, 'frameworks'), join(other, 'frameworks'), { recursive: true });
    writeFileSync(join(other, 'frameworks/octane.svg'), '<svg/>');
    expect(logoComponents(other).problems).toEqual([
      expect.stringMatching(/^frameworks\/octane\.svg is not the Octane logo of https:/),
    ]);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('a font, the tools that add code of their own and the logos are listed with their license text', () => {
  const { components, problems } = siteInventory([inter], publicDir);
  expect(problems).toEqual([]);
  expect(components.map((c) => c.name)).toEqual([
    '@fontsource-variable/inter',
    'Octane logo',
    'rolldown',
    'tailwindcss',
    'vite',
  ]);
  expect(components[0]!.texts.map((t) => t.text).join()).toContain('SIL OPEN FONT LICENSE');
});
