import type { E2EConfig } from 'e2e';
import { desktop } from '@e2e-dev/desktop';
import { web } from '@e2e-dev/web';
import { webTarget } from '@bake-native/testing/targets';
import { ios, iosRun, selectedTargets } from './ios-target';

// A pipeline on purpose-built hosts, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts): the
// stock hosts do not contain an app's own native view, so each target here is a host built with it.
// A native view the app declares itself (examples/native-view, native/views/Swatch.view.json):
// one test file (native-view/*.e2e.ts) on
//   web    the custom element (native/views/Swatch.web.js), Chromium
//   macos  the AppKit view (native/views/apple/SwatchView.swift), compiled into the generated
//          registration package and registered by it, driven through macOS accessibility
//   ios    the UIKit view in examples/ios-brownfield, driven by agent-device on the booted
//          simulator E2E_IOS_DEVICE. Build the catalog with this example:
//          BAKE_EXTRA_EXAMPLES="native-view|examples/native-view|Native view|Swatch"
//          examples/ios-brownfield/build-octane.sh, then build and install the app
// Build first: node tests/e2e/native-view/build.ts; then
//   pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.native-view.config.ts [--target web|macos]
const macApp = process.env.BAKE_NATIVE_VIEW_MAC_APP ?? '.e2e/native-view-mac/MacApp.app';
const targets = selectedTargets();
if (process.env.E2E_IOS_DEVICE && process.argv.includes('run') && (!targets.length || targets.includes('ios'))) {
  iosRun('set it to a free booted simulator for the native-view suite');
}

export default {
  tests: ['native-view/**/*.e2e.ts'],
  targets: [
    webTarget(web, {
      root: '../../examples/native-view/dist/web',
      browser: 'chromium',
      viewport: { width: 640, height: 480 },
      log: '.e2e/logs/native-view-web.log',
    }),
    { name: 'macos', engine: desktop(), app: { appPath: macApp } },
    ...(process.env.E2E_IOS_DEVICE ? [ios({ app: { launchArguments: ['-BakeE2EOpen', 'native-view'] } })] : []),
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
