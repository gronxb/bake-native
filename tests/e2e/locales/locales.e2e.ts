import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'e2e';
// The fixture's translations: what each locale's first screen and JS render show.
import { STRINGS } from '../../first-screen-locales/src/strings.js';

// First screens per locale (pipeline.locales.config.ts). In every language:
//   - the screen shows that language's strings (the app's locale() picked them);
//   - the first screen was the one baked for that language: the root adopted it as is (phase
//     adopted, nothing created again: a first screen in another language differs in its text
//     and remounts), and on iOS the bundle opened app.baked (en) or app.ko.baked (ko).

type Lang = keyof typeof STRINGS;
const FILE: Record<Lang, string> = { en: 'app.baked', ko: 'app.ko.baked', ar: 'app.ar.baked' };

async function showsStrings(screen: any, lang: Lang) {
  const t = STRINGS[lang];
  await expect(screen.getByText(t.title)).toBeVisible();
  await expect(screen.getByText(t.subtitle)).toBeVisible();
  for (const r of t.rows) await expect(screen.getByText(r)).toBeVisible();
  await expect(screen.getByText(t.action)).toBeVisible();
  for (const other of Object.keys(STRINGS) as Lang[]) {
    if (other !== lang) await expect(screen.getByText(STRINGS[other].title)).toHaveCount(0);
  }
}

// The web and macOS targets' language (one run per language, pipeline.locales.config.ts).
const LANG = (process.env.BAKE_E2E_LOCALE ?? 'en') as Lang;

test(
  `web in ${LANG}: localized strings and document direction`,
  { platforms: ['web'] },
  async ({ app, screen, browser }) => {
    await app.open('/');
    await showsStrings(screen, LANG);
    const direction = await browser.evaluate(() => getComputedStyle(document.documentElement).direction);
    assert.equal(direction, LANG === 'ar' ? 'rtl' : 'ltr');
  },
);

test(
  `macOS in ${LANG}: the first screen baked for ${LANG}, adopted as is`,
  { platforms: ['macos'] },
  async ({ screen, launch }: any) => {
    await showsStrings(screen, LANG);
    const a = await launch.adoption();
    assert.ok(a, 'the root showed no first screen');
    assert.equal(a.phase, 'Adopted', `phase ${a.phase}: ${a.mismatch}`);
    assert.equal(a.mismatch, '', a.mismatch);
    assert.equal(a.views_created, 0, `${a.views_created} views made again on adoption`);
    // Laid out the same way (ar: right to left in the bake and on the device): nothing moved.
    assert.equal(a.first_commit_shift, 0, `views moved by ${a.first_commit_shift} px at adoption`);
  },
);

// iOS: the brownfield app opens the fixture from its own first screen (-BakeE2ESource v4: the
// baked app.baked / app.ko.baked, no device cache), held, then hydrated; the app's launch state
// (Documents/bake-e2e.json) names the frame it opened and how the root took it over.
const BUNDLE = 'com.bakenative.examples.brownfield';
const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const statePath = (udid: string) => join(simctl('get_app_container', udid, BUNDLE, 'data'), 'Documents/bake-e2e.json');

async function waitAdoption(udid: string): Promise<Record<string, any>> {
  const end = Date.now() + 30000;
  let last: any = null;
  while (Date.now() < end) {
    const p = statePath(udid);
    if (existsSync(p)) {
      try {
        last = JSON.parse(readFileSync(p, 'utf8'));
      } catch {
        /* being written */
      }
      if (last && ['adopted', 'remounted', 'mounted'].includes(last.phase)) return last;
    }
    await pause(150);
  }
  throw new Error(`no adoption within 30 s; last state ${JSON.stringify(last)}`);
}

const IOS_ARGS: Record<Lang, string[]> = {
  en: ['-AppleLanguages', '(en)', '-AppleLocale', 'en_US'],
  ko: ['-AppleLanguages', '(ko)', '-AppleLocale', 'ko_KR'],
  ar: ['-AppleLanguages', '(ar)', '-AppleLocale', 'ar_EG'],
};

async function openIosLocale(device: any, screen: any, os: Lang, lang: Lang, prewarm: string[] = []) {
  const udid: string = device.unstable_raw.deviceId;
  rmSync(statePath(udid), { force: true });
  await device.openApp(BUNDLE, {
    relaunch: true,
    launchArguments: ['-BakeE2EOpen', 'locales', '-BakeE2ESource', 'v4', ...prewarm, ...IOS_ARGS[os]],
  });
  let s = await waitAdoption(udid);
  for (let i = 0; i < 40 && s.firstCommitShift === undefined; i++) {
    await pause(150);
    s = JSON.parse(readFileSync(statePath(udid), 'utf8'));
  }
  assert.equal(s.locale, lang, `the bundle's app locale is ${s.locale}`);
  assert.equal(s.bundleFrame, FILE[lang], `opened ${s.bundleFrame}`);
  assert.equal(s.phase, 'adopted', `phase ${s.phase}: ${s.mismatch}`);
  assert.equal(s.viewsCreatedOnAdopt, 0, `${s.viewsCreatedOnAdopt} views made again on adoption`);
  assert.equal(s.firstCommitShift, 0, `views moved by ${s.firstCommitShift} px at adoption`);
  await showsStrings(screen, lang);
  return s;
}

for (const lang of ['en', 'ko', 'ar'] as Lang[]) {
  test(
    `iOS in ${lang}: ${FILE[lang]}, adopted as is`,
    { platforms: ['ios'], timeout: 120000, video: 'off' },
    async ({ device, screen }: any) => {
      // Arabic opens through a prewarm laid out independently of mounting the screen.
      const prewarm = lang === 'ar' ? ['-BakeE2EPrewarm', 'auto'] : [];
      const s = await openIosLocale(device, screen, lang, lang, prewarm);
      if (lang === 'ar')
        assert.match(
          String(s.prewarm ?? ''),
          /^(hit|relayout|file)$/,
          `the screen did not open from its prewarm: ${s.prewarm}`,
        );
    },
  );
}

test(
  'iOS setLocale: save and clear the choice for the next launch',
  { platforms: ['ios'], timeout: 180000, video: 'off' },
  async ({ device, screen }: any) => {
    await openIosLocale(device, screen, 'en', 'en');
    await screen.getByText(STRINGS.en.action).tap();
    await expect(screen.getByText(STRINGS.en.saved)).toBeVisible();
    await expect(screen.getByText(STRINGS.en.title)).toBeVisible();

    await openIosLocale(device, screen, 'en', 'ko');
    await screen.getByText(STRINGS.ko.action).tap();
    await expect(screen.getByText(STRINGS.ko.saved)).toBeVisible();
    await expect(screen.getByText(STRINGS.ko.title)).toBeVisible();

    // A different OS preference verifies that clearing does not save an explicit fallback.
    await openIosLocale(device, screen, 'ar', 'ar');
  },
);
