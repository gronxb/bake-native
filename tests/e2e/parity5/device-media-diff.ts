#!/usr/bin/env node
// Which comparison pages look different on a device with a finger, or with less motion: those need a new reference.
//   node tests/e2e/parity5/device-media-diff.ts [--only a,b]   after parity5/build.ts --targets web
// Each built page opens in the same Chromium with a mouse, with a finger, and with "reduced motion" off. It prints every
// computed value that differs. First it has to find the planted differences of a small page, so an empty list means that
// there are none.
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';
import { launchReference } from '../support/reference-browser.ts';
import { variantOf } from './cell.ts';
import { out } from './variants.ts';
import { chromiumArgs } from './web.ts';

type Motion = 'reduce' | 'no-preference';

/** One line for each computed value of each element and of its `::before` and `::after`. */
async function styles(
  browser: Browser,
  url: string,
  colorScheme: 'light' | 'dark',
  reducedMotion: Motion,
  readyText?: string,
) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme,
    reducedMotion,
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  try {
    const page = await context.newPage();
    await page.goto(`${url}index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => (document.getElementById('root')?.children.length ?? 0) > 0, null, {
      timeout: 15_000,
    });
    // A page that is still loading has other sizes: the canvas of `webgpu` is 360x640 until its GPU view is there.
    if (readyText) await page.getByText(readyText, { exact: true }).waitFor({ state: 'visible', timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    return await page.evaluate(() => {
      const found: Record<string, string> = {};
      // A value in the middle of an animation says nothing about the rules.
      for (const animation of document.getAnimations()) {
        try {
          animation.finish();
        } catch {
          animation.cancel();
        }
      }
      [...document.querySelectorAll('html, body, #root *')].forEach((element, at) => {
        const name = `${at} ${element.tagName.toLowerCase()}${element.id && `#${element.id}`}`;
        for (const pseudo of ['', '::before', '::after']) {
          const style = getComputedStyle(element, pseudo || null);
          if (pseudo && style.content === 'none') continue;
          for (const property of style) found[`${name}${pseudo} ${property}`] = style.getPropertyValue(property);
        }
      });
      return found;
    });
  } finally {
    await context.close();
  }
}

function differences(a: Record<string, string>, b: Record<string, string>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => a[key] !== b[key])
    .map((key) => `${key}: ${a[key] ?? 'not there'} -> ${b[key] ?? 'not there'}`);
}

/** The differences of the page in `dir`, light and dark. */
async function compare(mouse: Browser, finger: Browser, dir: string, readyText?: string) {
  const server = await serve(dir);
  try {
    const pointer: string[] = [];
    const motion: string[] = [];
    for (const scheme of ['light', 'dark'] as const) {
      const [before, touched, moving] = await Promise.all([
        styles(mouse, server.url, scheme, 'reduce', readyText),
        styles(finger, server.url, scheme, 'reduce', readyText),
        styles(finger, server.url, scheme, 'no-preference', readyText),
      ]);
      const named = (all: string[]) => all.map((line) => `${scheme}: ${line}`);
      pointer.push(...named(differences(before, touched)));
      motion.push(...named(differences(touched, moving)));
    }
    return { pointer, motion };
  } finally {
    await server.close();
  }
}

/** What reduced motion is for. Any other value that depends on it would be drawn at rest too. */
const isMotion = (line: string) => / (transition|animation)-[\w-]+: /.test(line);

async function control(mouse: Browser, finger: Browser) {
  const dir = mkdtempSync(join(tmpdir(), 'device-media-'));
  try {
    writeFileSync(
      join(dir, 'index.html'),
      `<!doctype html><style>
        p { width: 1px; transition-duration: 1s }
        @media (hover) { p { width: 2px } p::after { content: 'x'; height: 3px } }
        @media (prefers-reduced-motion: reduce) { p { transition-duration: 0s; opacity: 0.5 } }
      </style><div id="root"><p>x</p></div>`,
    );
    const { pointer, motion } = await compare(mouse, finger, dir);
    const has = (lines: string[], text: string) => lines.some((line) => line.includes(text));
    const seen =
      has(pointer, 'p width: 2px -> 1px') &&
      has(pointer, 'p::after content: "x" -> not there') &&
      has(motion, 'p transition-duration: 0s -> 1s') &&
      motion.filter((line) => !isMotion(line)).every((line) => line.includes('p opacity: 0.5 -> 1')) &&
      has(motion, 'p opacity: 0.5 -> 1');
    if (!seen) throw new Error(`the planted differences were not found:\n${[...pointer, ...motion].join('\n')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const only = args[0] === '--only' ? args[1]?.split(',') : undefined;
const [mouse, finger] = await Promise.all([
  launchReference({ args: chromiumArgs(1) }, 'mouse'),
  launchReference({ args: chromiumArgs(1) }, 'finger'),
]);
try {
  await control(mouse, finger);
  console.log('control: the planted differences are found');
  const variants = join(out, 'variants');
  const built = (existsSync(variants) ? readdirSync(variants) : []).filter(
    (name) => (!only || only.includes(name)) && existsSync(join(variants, name, 'dist/web/index.html')),
  );
  const missing = only?.filter((name) => !built.includes(name)) ?? [];
  if (!built.length || missing.length)
    throw new Error(
      `no web build of ${missing.join(', ') || 'any page'}: node tests/e2e/parity5/build.ts --targets web`,
    );
  const found: string[] = [];
  const queue = [...built];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const { pointer, motion } = await compare(
          mouse,
          finger,
          join(variants, name, 'dist/web'),
          variantOf(name).readyText,
        );
        found.push(...pointer.map((line) => `${name}: pointer: ${line}`));
        found.push(...motion.filter((line) => !isMotion(line)).map((line) => `${name}: motion: ${line}`));
      }
    }),
  );
  for (const line of found.toSorted()) console.log(line);
  console.log(`${built.length} pages, light and dark: ${found.length} values differ`);
} finally {
  await Promise.all([mouse.close(), finger.close()]);
}
