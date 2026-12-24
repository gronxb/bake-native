import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { createAdb } from '@bake-native/testing/adb';
import { test } from '../android/fixtures.ts';
import type { parity5Host } from '../parity5/android-host.ts';
import { STRINGS } from '../../first-screen-locales/src/strings.js';

// First screens per locale on Android (pipeline.android-legs.config.ts): tests/first-screen-locales
// (locales en, ko, ar) in the parity5 test host (bakenative-demo Parity5Activity, which writes the
// first screen file the bundle opened, its app locale and the core's adoption check). The app's
// language is the app's own (`cmd locale set-app-locales`, LocaleManager's per-app language),
// never the device's: the host passes LocaleList.getDefault() and its saved choice
// (SharedPreferences `bakenative.locale`, key `BakeNativeAppLocale.<app>`) to the core (locale.rs), the core picks the app locale, and the
// bundle opens app.<tag>.baked.
//   en, ko, ar  app.baked / app.ko.baked / app.ar.baked, adopted as is: phase adopted, nothing made
//            again, the first commit moved nothing (first_commit_shift 0); ar is laid out right
//            to left in the bake and on the device alike
//   setLocale  the action calls setLocale('ko') on an English screen; relaunched with the app in
//            English, the saved choice goes first: app.ko.baked, adopted. The Korean action
//            clears the choice; the next launch follows the app language again.
// Build: node tests/e2e/locales/build.ts --target android, and the bakenative-demo debug APK
// (node tests/e2e/parity5/build.ts --targets android, or BAKE_ANDROID_APK).

type Lang = keyof typeof STRINGS;
type Adb = ReturnType<typeof createAdb>;
type Host = ReturnType<typeof parity5Host>;

type Capture = {
  bundle: { locale: string | null; frame: string | null };
  phase: string;
  launch: { detail?: string; viewsCreated: number };
  prewarm?: { outcome?: string; vmsAtReady?: number };
  adoption: { first_commit_shift: number };
  tree: { nodes: { text?: string; testId?: string; onScreen?: boolean; rect?: number[] }[] };
  errors?: string[];
  page: number[];
  scale: number;
};
const FILE: Record<Lang, string> = { en: 'app.baked', ko: 'app.ko.baked', ar: 'app.ar.baked' };
const PKG = 'com.bakenative.demo';
const SAVED = 'shared_prefs/bakenative.locale.xml';
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '../../first-screen-locales/dist/android');
const parityFont = join(here, '../parity5/fonts/BakeParitySans-Regular.ttf');
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The fixture's dist/android in the app's files/locales/bundle (every first screen with it). */
async function pushBundle(adb: Adb): Promise<string> {
  if (!existsSync(join(dist, 'app.hbc')))
    throw new Error(`${dist} missing: node tests/e2e/locales/build.ts --target android`);
  const tmp = '/data/local/tmp/bake-locales';
  await adb.shell(`rm -rf ${tmp} && mkdir -p ${tmp}/fonts`);
  for (const f of readdirSync(dist)) await adb.push(join(dist, f), `${tmp}/`);
  // Parity5Activity registers the files of fonts/ it finds (it wants one); the fixture uses system-ui.
  await adb.push(parityFont, `${tmp}/fonts/`);
  await adb.shell(`chmod -R a+rX ${tmp}`);
  await adb.runAs(PKG, `rm -rf files/locales && mkdir -p files/locales && cp -r ${tmp} files/locales/bundle`);
  return 'locales/bundle';
}

/** The app's own language (LocaleManager, Android 13+); '' follows the device again. */
const setAppLocale = (adb: Adb, tag: string) => adb.shell(`cmd locale set-app-locales ${PKG} --locales '${tag}'`);
/** Forgets the app's saved choice (setLocale): its SharedPreferences file. */
const clearSaved = (adb: Adb) => adb.runAs(PKG, `rm -f ${SAVED}`);

/** Opens the bundle (hydrated without holding the snapshot) and returns its hydrated.json. */
async function open(p5: Host, bundle: string, extra: Record<string, string | boolean> = {}): Promise<Capture> {
  await p5.stop();
  await p5.setDisplay({ density: 320 });
  await p5.start({ bundle, out: 'locales/out', hold: false, size: '390x780', ...extra });
  if (extra.hold === true) {
    const baked = await p5.waitFile('locales/out', 'snapshot.json', 60000);
    assert.equal(baked.phase, 'frame');
    assert.equal(baked.bundle?.frame, FILE.ar);
    assert.equal(baked.prewarm?.outcome, 'hit');
    assert.equal(baked.vms, 0);
    await p5.next();
  }
  return p5.waitFile('locales/out', 'hydrated.json', 60000);
}

function adoptedAsIs(h: Capture, lang: Lang) {
  assert.equal(h.bundle?.locale, lang, `the bundle's app locale is ${h.bundle?.locale}`);
  assert.equal(h.bundle?.frame, FILE[lang], `opened ${h.bundle?.frame}`);
  assert.equal(h.phase, 'adopted', `phase ${h.phase}: ${h.launch?.detail}`);
  assert.equal(h.launch?.viewsCreated, 0, `${h.launch?.viewsCreated} views made again on adoption`);
  assert.ok(h.adoption, 'no adoption record');
  assert.equal(h.adoption.first_commit_shift, 0, `views moved by ${h.adoption.first_commit_shift} px at adoption`);
  const texts = h.tree.nodes
    .map((n) => n.text)
    .filter(Boolean)
    .join('\n');
  assert.ok(texts.includes(STRINGS[lang].title), `the screen does not show ${lang}'s title: ${texts.slice(0, 200)}`);
  assert.deepEqual(h.errors ?? [], [], `host errors: ${(h.errors ?? []).join(' | ')}`);
}

for (const lang of ['en', 'ko', 'ar'] satisfies Lang[]) {
  test(
    `android in ${lang}: ${FILE[lang]}, adopted as is`,
    { platforms: ['android'], timeout: 180000, video: 'off' },
    async ({ adb, p5 }) => {
      const bundle = await pushBundle(adb);
      try {
        await clearSaved(adb);
        await setAppLocale(adb, lang);
        const h = await open(p5, bundle, lang === 'ar' ? { prewarm: '390x780', hold: true } : {});
        if (lang === 'ar') {
          assert.equal(h.prewarm?.outcome, 'hit');
          assert.equal(h.prewarm?.vmsAtReady, 0);
        }
        console.log(
          `[locales] ${lang}: ${JSON.stringify(h.bundle)} phase ${h.phase} views ${h.launch?.viewsCreated} shift ${h.adoption?.first_commit_shift}`,
        );
        adoptedAsIs(h, lang);
      } finally {
        await p5.stop();
        await setAppLocale(adb, '');
      }
    },
  );
}

test(
  'android setLocale: save and clear the choice for the next launch',
  { platforms: ['android'], timeout: 240000, video: 'off' },
  async ({ adb, p5 }) => {
    const bundle = await pushBundle(adb);
    const readPreferences = () => adb.runAs(PKG, `cat ${SAVED} 2>/dev/null || true`);
    const tapAction = async (screen: Capture, lang: Lang) => {
      const nodes = screen.tree.nodes;
      const action =
        nodes.find((n) => n.testId === 'action') ?? nodes.find((n) => n.text === STRINGS[lang].action && n.onScreen);
      assert.ok(action?.rect, 'no action on the screen');
      const [x, y, w, h] = action.rect;
      const tap = [
        Math.round(screen.page[0] + (x + w / 2) * screen.scale),
        Math.round(screen.page[1] + (y + h / 2) * screen.scale),
      ];
      await adb.shell(`input tap ${tap[0]} ${tap[1]}`);
    };
    try {
      await clearSaved(adb);
      await setAppLocale(adb, 'en');
      const en = await open(p5, bundle, { stay: true });
      adoptedAsIs(en, 'en');
      await tapAction(en, 'en');
      let saved = '';
      for (let i = 0; i < 40 && !saved.includes('BakeNativeAppLocale'); i++) {
        await pause(150);
        saved = await readPreferences();
      }
      assert.match(saved, /name="BakeNativeAppLocale\.[^"]+">ko</, `setLocale('ko') saved nothing: ${saved}`);
      // Relaunched, the app still in English: the saved choice goes first.
      const ko = await open(p5, bundle, { stay: true });
      console.log(
        `[locales] setLocale ko, app in en: ${JSON.stringify(ko.bundle)} phase ${ko.phase} shift ${ko.adoption?.first_commit_shift}`,
      );
      adoptedAsIs(ko, 'ko');
      await tapAction(ko, 'ko');
      for (let i = 0; i < 40 && saved.includes('BakeNativeAppLocale'); i++) {
        await pause(150);
        saved = await readPreferences();
      }
      assert.doesNotMatch(saved, /BakeNativeAppLocale/, 'setLocale(null) kept a saved choice');
      // Pick an OS language different from both English and the saved choice, so persisting
      // another explicit language cannot satisfy the clearing check.
      await setAppLocale(adb, 'ar');
      adoptedAsIs(await open(p5, bundle), 'ar');
    } finally {
      await p5.stop();
      await clearSaved(adb);
      await setAppLocale(adb, '');
    }
  },
);
