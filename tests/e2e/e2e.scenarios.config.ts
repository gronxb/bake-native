import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { E2EConfig } from 'e2e';
import { gateway } from 'ai';
import { openai } from '@ai-sdk/openai';
import { chatgpt } from 'e2e/oauth/chatgpt';
import { mobile } from '@e2e-dev/mobile';
import { mobileTools } from '@e2e-dev/mobile/tools';
import { web } from '@e2e-dev/web';
import { BUNDLES, cloudMobileTarget, webTarget } from '@bake-native/testing/targets';
import { android } from './android-target';
import { ios, iosDevices, iosRun, selectedTargets } from './ios-target';

// Unified Brownfield E2E config: new scenarios register in `scenarios.ts` and add a spec under
// `tests/e2e/<scenario>/*.e2e.ts` instead of creating a new `e2e.<name>.config.ts`.
//
// Supports:
// - Parallel local multi-device pools:
//     E2E_IOS_DEVICE=<udid1>,<udid2> E2E_ANDROID_SERIAL=emulator-5554,emulator-5556 \
//       pnpm --filter @bake-native/e2e-tests exec e2e run --config e2e.scenarios.config.ts --workers 4
// - agent-device cloud sessions (attach to existing like `demo` or allocate fresh per worker):
//     E2E_IOS_CLOUD_SESSIONS=demo pnpm --filter @bake-native/e2e-tests exec e2e run \
//       --config e2e.scenarios.config.ts --target ios-cloud brownfield-parity/
//     E2E_IOS_CLOUD=1 E2E_ANDROID_CLOUD=1 E2E_WORKERS=2 pnpm --filter @bake-native/e2e-tests exec e2e run \
//       --config e2e.scenarios.config.ts --target ios-cloud,android-cloud brownfield-parity/
// - AI agent verification (`agents.default` & `agents.parity`):
//     Uses `AI_GATEWAY_API_KEY` (gateway), `OPENAI_API_KEY` (@ai-sdk/openai), or local `e2e login openai` (ChatGPT).

// For a USB iPhone set E2E_IOS_PHYSICAL=1 and E2E_IOS_DEVICE to its agent-device name.
// simctl preflight and cleanup only apply to simulators.
if (process.argv.includes('run') && selectedTargets().includes('ios') && process.env.E2E_IOS_PHYSICAL !== '1') {
  iosRun('set it to a free booted simulator (or comma-separated pool) with the brownfield app installed');
}

function splitCsv(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveAgentModel() {
  const override = process.env.E2E_AGENT_MODEL?.trim();
  if (process.env.AI_GATEWAY_API_KEY) {
    return gateway(override || 'openai/gpt-6-luna-fast');
  }
  if (process.env.OPENAI_API_KEY) {
    return openai(override || 'gpt-4o');
  }
  return chatgpt(override || 'gpt-6-luna');
}

const iosTargetEntry = ios();
const androidLocalTarget =
  process.env.E2E_ANDROID_SERIAL || process.env.E2E_ANDROID_DEVICE
    ? android({ name: 'android', bundleId: BUNDLES.androidBrownfield })
    : null;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultIosCloudApp = resolve(
  repoRoot,
  'examples/ios-brownfield/build/Build/Products/Release-iphonesimulator/iOSBrownfield.app',
);
const defaultAndroidCloudApp = resolve(
  repoRoot,
  'examples/android-brownfield/app/build/outputs/apk/release/app-release.apk',
);
const iosCloudAppPath =
  process.env.E2E_IOS_CLOUD_APP?.trim() || (existsSync(defaultIosCloudApp) ? defaultIosCloudApp : undefined);
const androidCloudAppPath =
  process.env.E2E_ANDROID_CLOUD_APP?.trim() ||
  (existsSync(defaultAndroidCloudApp) ? defaultAndroidCloudApp : undefined);

// Listing an explicitly requested cloud target needs neither a lease nor an installed app.
function cloudEnabled(platform: 'ios' | 'android', sessions: string[]) {
  const flag = `E2E_${platform.toUpperCase()}_CLOUD`;
  if (sessions.length || process.env[flag] === '1') return true;
  if (!selectedTargets().includes(`${platform}-cloud`)) return false;
  if (process.argv.includes('list')) return true;
  throw new Error(`Set ${flag}_SESSIONS to a leased ${platform} session or use pnpm test:brownfield:list.`);
}

const iosCloudSessions = splitCsv(process.env.E2E_IOS_CLOUD_SESSIONS);
const iosCloudTarget = cloudEnabled('ios', iosCloudSessions)
  ? cloudMobileTarget(mobile, {
      name: 'ios-cloud',
      platform: 'ios',
      bundleId: BUNDLES.iosBrownfield,
      provider: {
        ...(iosCloudSessions.length > 0
          ? { sessions: iosCloudSessions, overflow: process.env.E2E_IOS_CLOUD === '1' }
          : {}),
        ...(iosCloudAppPath ? { appPath: iosCloudAppPath, bundleId: BUNDLES.iosBrownfield } : {}),
      },
    })
  : null;

const androidCloudSessions = splitCsv(process.env.E2E_ANDROID_CLOUD_SESSIONS);
const androidCloudTarget = cloudEnabled('android', androidCloudSessions)
  ? cloudMobileTarget(mobile, {
      name: 'android-cloud',
      platform: 'android',
      bundleId: BUNDLES.androidBrownfield,
      provider: {
        ...(androidCloudSessions.length > 0
          ? { sessions: androidCloudSessions, overflow: process.env.E2E_ANDROID_CLOUD === '1' }
          : {}),
        ...(androidCloudAppPath ? { appPath: androidCloudAppPath, bundleId: BUNDLES.androidBrownfield } : {}),
      },
    })
  : null;

const targets = [
  webTarget(web, {
    name: 'web',
    browser: 'chromium',
    root: '../..',
    viewport: { width: 402, height: 874 },
    log: '.e2e/logs/scenarios-web.log',
    app: { permissions: { 'clipboard-read': 'grant', 'clipboard-write': 'grant' } },
  }),
  iosTargetEntry,
  ...(iosCloudTarget ? [iosCloudTarget] : []),
  ...(androidLocalTarget ? [androidLocalTarget] : []),
  ...(androidCloudTarget ? [androidCloudTarget] : []),
];

const sharedMobileTools = mobileTools(
  iosTargetEntry.engine,
  ...(iosCloudTarget ? [iosCloudTarget.engine] : []),
  ...(androidLocalTarget ? [androidLocalTarget.engine] : []),
  ...(androidCloudTarget ? [androidCloudTarget.engine] : []),
);

const envWorkers = Number(process.env.E2E_WORKERS);
// Workers reload this config without the main process's --target arguments.
const poolCapacity = Math.max(
  1,
  iosDevices().length,
  splitCsv(process.env.E2E_ANDROID_SERIAL).length,
  iosCloudSessions.length,
  androidCloudSessions.length,
);
const workers = Number.isFinite(envWorkers) && envWorkers >= 1 ? envWorkers : poolCapacity;

const brownfieldContext = [
  'BakeNative Brownfield is a cross-platform mobile and web showcase app (com.bakenative.examples.brownfield) running identical screens on Web, iOS (UIKit/SwiftUI), Android (Views/Compose), and macOS.',
  'Screens open directly via launch arguments or URLs; the top navigation bar shows the screen title and Back / Navigate up button.',
  'Universal UI ("Controls") has Settings heading, truncated single-line text, Save/Share/Later buttons, Pressed N times counter, Notifications and Sync over cellular switches, Remember me checkbox, Volume slider, Theme/Size pickers, Ada and Notes text inputs, and a Controls/About tab bar.',
  'Registry modules shows a "Registry modules" heading, "Run all 20 modules" button, and category cards (System, Behavior Primitives, Device & Hardware, Storage & Security).',
  'System modules has Copy text, Paste text, Open example.com, Can open, and Share buttons with result lines next to each. Copy text resolves void as "copy ok: null", "copy ok: undefined", or "copy ok: -" (all are expected success) and Paste text prints "paste ok: \\"bakenative clipboard <N>\\"".',
  'Embedded Order screen combines native summary/delivery-speed controls (Standard/Express) with a BakeNative delivery card (No tip, $2, $5). Embedded Home screen combines native Week/Month controls with a BakeNative steps bar chart.',
].join(' ');

const agentModel = resolveAgentModel();

export default {
  tests: [
    'a11y-overlays/*.e2e.ts',
    'native-dialogs/*.e2e.ts',
    'websocket/*.e2e.ts',
    'web-worker/*.e2e.ts',
    'page-visibility/*.e2e.ts',
    'modal-dialog/*.e2e.ts',
    'visual-viewport/*.e2e.ts',
    'norrow/*.e2e.ts',
    'product-detail/*.e2e.ts',
    'drag-card/*.e2e.ts',
    'registry-modules/*.e2e.ts',
    'scheme-auth/*.e2e.ts',
    'binary-fetch/*.e2e.ts',
    'codex-relay/*.e2e.ts',
    'enriched-markdown/*.e2e.ts',
    'webgpu/*.e2e.ts',
    'holo-cards/tilted-seam.e2e.ts',
    'react-shadcn-base/*.e2e.ts',
    'react-shadcn/interactions.e2e.ts',
    'catalog/*.e2e.ts',
    'router/*.e2e.ts',
    'keyboard/*.e2e.ts',
    'intl-format/format.e2e.ts',
    'brownfield-parity/*.e2e.ts',
  ],
  targets,
  agents: {
    default: {
      model: agentModel,
      context: brownfieldContext,
      system:
        'You are a careful cross-platform QA engineer verifying BakeNative screens on Web, iOS, and Android. Act decisively using visible labels and verify each expected UI change on screen.',
      tools: sharedMobileTools,
      maxSteps: 20,
      maxModelCalls: 20,
    },
    parity: {
      model: agentModel,
      context: brownfieldContext,
      system:
        'You are auditing cross-platform UI and behavioral parity. Reject screens where controls overlap the status bar or navigation bar, render blank/missing, or fail to update state after interaction.',
      tools: sharedMobileTools,
      maxSteps: 20,
      maxModelCalls: 20,
    },
  },
  assertionTimeout: 15000,
  actionTimeout: 45000,
  workers,
  fullyParallel: process.env.E2E_FULLY_PARALLEL === '1',
  retries: 0,
} satisfies E2EConfig;
