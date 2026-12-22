#!/usr/bin/env node
// Records chromium.json, the reference of scenarios/view-defaults/text-align.e2e.ts.
//   node tests/e2e/prepare.ts web --only tests/view-defaults/app
//   node tests/e2e/support/text-align/record-chromium.ts [folder for the screenshots]
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { serve } from '../../../parity/lib/serve.ts';
import { chromiumArgs } from '../../parity5/web.ts';
import { VIEWPORT } from '../viewport.ts';
import { type Cells, GROUPS, type GroupName, readCells } from './cells.ts';

const here = import.meta.dirname;
const shots = process.argv[2];
const scale = 2;
const server = await serve(path.join(here, '../../../view-defaults/app/dist/web'));
const browser = await chromium.launch({ args: chromiumArgs(scale) });
try {
  const page = await browser.newPage({ viewport: { ...VIEWPORT }, deviceScaleFactor: scale });
  await page.goto(server.url + 'index.html');
  await page.getByRole('button', { name: 'Text align' }).click();
  const groups: Partial<Record<GroupName, Cells>> = {};
  for (const group of Object.keys(GROUPS) as GroupName[]) {
    const action = group === 'changed' ? 'Apply change' : `Show ${group}`;
    await page.getByRole('button', { name: action, exact: true }).click();
    await page.getByText(group === 'changed' ? 'ta:change:changed' : `ta:${group}`, { exact: true }).waitFor();
    const image = await page.screenshot();
    if (shots) {
      mkdirSync(shots, { recursive: true });
      writeFileSync(path.join(shots, `${group}.png`), image);
    }
    groups[group] = readCells(PNG.sync.read(image), group);
  }
  const reference = { chromium: browser.version(), groups };
  writeFileSync(path.join(here, 'chromium.json'), JSON.stringify(reference, null, 1) + '\n');
  console.log(`Chromium ${browser.version()}: ${Object.keys(groups).length} groups`);
} finally {
  await browser.close();
  await server.close();
}
