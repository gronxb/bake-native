import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { webTarget } from '@bake-native/testing/targets';
import { ios, iosRun, selectedTargets } from './ios-target';
import { PARITY5_MAC, withoutHosts } from './support/missing-host.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts).
// First screens per locale (locales/locales.e2e.ts) on tests/first-screen-locales
// (bake.config.ts locales: en, ko, ar). BAKE_E2E_LOCALE (en, ko, ar; default en) is the language of the web
// target, one run each:
//   web    dist/web, Playwright's locale en-US / ko-KR
//   macos  not covered: its host was removed (#669)
//   ios    examples/ios-brownfield with the fixture as an extra example (BAKE_EXTRA_EXAMPLES,
//          BAKE_FRAME=1), both languages in one run from launch arguments (-AppleLanguages /
//          -AppleLocale): the simulator stays en-US
// Build: node tests/e2e/locales/build.ts [--target web,mac,ios]; then
//   BAKE_E2E_LOCALE=ko pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.locales.config.ts [--target …]
const bundle = '../first-screen-locales/dist';
const lang = process.env.BAKE_E2E_LOCALE ?? 'en';
const WEB_LOCALE: Record<string, string> = { en: 'en-US', ko: 'ko-KR', ar: 'ar-EG' };
if (!WEB_LOCALE[lang]) throw new Error(`BAKE_E2E_LOCALE=${lang}: the fixture has en, ko and ar`);
const targets = selectedTargets();
const worker = typeof process.send === 'function';
if (targets.includes('ios') || (targets.length === 0 && !(worker && !process.env.E2E_IOS_DEVICE))) {
  iosRun('set it to a booted simulator you hold (the run never picks one)');
}
withoutHosts([PARITY5_MAC]);
export default {
  tests: ['locales/**/*.e2e.ts'],
  targets: [
    webTarget(web, { root: `${bundle}/web`, locale: WEB_LOCALE[lang], log: `.e2e/logs/locales-web-${lang}.log` }),
    ios(),
  ],
  actionTimeout: 90000,
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
