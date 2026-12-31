#!/usr/bin/env node
// iPhone Duo SwiftUI regression E2E: verifies the three foldable / SwiftUI layout invariants
// on a real booted iPhone Duo simulator via agent-device:
//   1. Folded pose: a NavigationStack trailing toolbar button ("Settings") inside a
//      scrollsPage = false BakeNativeRootView sits below the Duo's right-side system rail
//      (not obscured behind the status bar at y < 100).
//   2. Folded pose + soft keyboard: tapping a TextField near the bottom of the SwiftUI Form
//      scrolls it cleanly above the keyboard (field.y + field.height <= keyboard.y).
//   3. Unfolded pose: a centered max-width Host (`width: '100%', maxWidth: 700, margin: '0 auto'`)
//      is horizontally centered (`|leftGap - rightGap| <= 4 pt`) with the trailing toolbar button
//      aligned inside the column and clear of the right status bar.
//
// Usage:
//   E2E_IOS_DEVICE=<duo-udid> node tests/e2e/duo-swiftui/ios.ts
//   DUO_SKIP_BUILD=1   reuse the existing built .app in tests/e2e/.out/duo-swiftui-build
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { agentDeviceCommand } from '../agent-device-runner.ts';
import { encodePropsStyles } from '../../../packages/core/src/signal/style-keys.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const outRoot = join(repo, 'tests/e2e/.out/duo-swiftui');
const buildRoot = join(repo, 'tests/e2e/.out/duo-swiftui-build');
const udid = process.env.E2E_IOS_DEVICE ?? '';

const BUNDLE_ID = 'com.bakenative.e2e.duo-swiftui';
const session = process.env.E2E_IOS_SESSION || `duo-swiftui-${process.pid}`;
const appPath = join(buildRoot, 'Build/Products/Debug-iphonesimulator/DuoSwiftUIE2E.app');

const failures: string[] = [];
const ok = (s: string) => console.log(`ok   ${s}`);
const fail = (s: string) => {
  failures.push(s);
  console.log(`FAIL ${s}`);
};

const ad = (...args: string[]) => {
  const [command, ...lead] = agentDeviceCommand();
  const r = spawnSync(command, [...lead, ...args, '--session', session, '--udid', udid, '--platform', 'ios'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
};

type A11yNode = {
  type?: string;
  label?: string;
  value?: string;
  rect?: { x: number; y: number; width: number; height: number };
};

function snapshotNodes(): A11yNode[] {
  const r = ad('snapshot', '--json');
  if (!r.ok) throw new Error(`snapshot failed: ${r.out}`);
  const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
  return (j?.data?.nodes ?? []) as A11yNode[];
}

function buildFixtureAndApp() {
  if (process.env.DUO_SKIP_BUILD === '1' && existsSync(appPath)) {
    ok('reusing existing DuoSwiftUIE2E.app (DUO_SKIP_BUILD=1)');
    return;
  }
  const bundleDir = join(outRoot, 'Bundle');
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(bundleDir, { recursive: true });
  copyFileSync(join(here, 'App.swift'), join(outRoot, 'App.swift'));
  copyFileSync(join(here, 'project.yml'), join(outRoot, 'project.yml'));

  // Self-contained Signal Engine JS bundle exercising:
  // - encodePropsStyles({ style: { height: '100vh', width: '100%', maxWidth: 700, margin: '0 auto' } })
  // - NavigationStack + Form + tall sections + bottom TextField + topBarTrailing Settings button
  const encodedStyles = [...encodePropsStyles({
    style: { height: '100vh', width: '100%', maxWidth: 700, margin: '0 auto' },
  }).entries()]
    .map(([keyId, { value, unit }]) => `      __bn.style(host, ${keyId}, ${value}, ${unit});`)
    .join('\n');
  const appJs = `
    (function () {
      var root = __bn.root();
      var host = __bn.createCustom(5); // BAKE_CUSTOM_TYPE_SWIFTUI
${encodedStyles}

      function sui(id, kind, props, children) {
        return { id: id, kind: kind, props: props || {}, text: '', children: children || [] };
      }
      var payload = sui(1, 'host', { colorScheme: 'dark' }, [
        sui(2, 'navigationstack', {}, [
          sui(3, 'form', { modifiers: [{ $type: 'navigationTitle', title: 'Duo Check' }] }, [
            sui(4, 'section', { title: 'Computers' }, [
              sui(5, 'button', { label: 'Primary MacBook Pro' }),
              sui(6, 'button', { label: 'Workstation PC' }),
              sui(7, 'button', { label: 'Studio Mac mini' }),
              sui(8, 'button', { label: 'Lab Server' }),
              sui(14, 'button', { label: 'Build Server' }),
              sui(15, 'button', { label: 'Media Host' }),
            ]),
            sui(9, 'section', { title: 'Add Another' }, [
              sui(10, 'button', { label: 'Scan QR Code' }),
              sui(11, 'textfield', { placeholder: 'Paste link', text: '' }),
            ]),
          ]),
          sui(12, 'toolbaritem', { placement: 'topBarTrailing' }, [
            sui(13, 'button', {
              label: 'Settings',
              systemImage: 'gearshape',
              modifiers: [{ $type: 'labelStyle', style: 'iconOnly' }],
            }),
          ]),
        ]),
      ]);
      __bn.customPayload(host, JSON.stringify(payload));
      __bn.insert(root, host, null);
      __bn.commit();
    })();
  `;
  writeFileSync(join(bundleDir, 'app.js'), appJs, 'utf8');
  writeFileSync(join(bundleDir, 'app.css'), ':root { background: #000; color-scheme: dark; }\nhtml, body { margin: 0; }\n', 'utf8');

  execFileSync('xcodegen', ['generate', '--spec', join(outRoot, 'project.yml'), '--project', outRoot], {
    cwd: outRoot,
    stdio: 'inherit',
  });
  execFileSync(
    'xcodebuild',
    [
      '-project',
      join(outRoot, 'DuoSwiftUIE2E.xcodeproj'),
      '-scheme',
      'DuoSwiftUIE2E',
      '-configuration',
      'Debug',
      '-destination',
      `platform=iOS Simulator,id=${udid}`,
      '-derivedDataPath',
      buildRoot,
      'build',
    ],
    { cwd: outRoot, stdio: 'inherit' },
  );
  ok('built DuoSwiftUIE2E.app');
}

const sizes = new Set([
  'extra-small', 'small', 'medium', 'large', 'extra-large', 'extra-extra-large', 'extra-extra-extra-large',
  'accessibility-medium', 'accessibility-large', 'accessibility-extra-large',
  'accessibility-extra-extra-large', 'accessibility-extra-extra-extra-large',
]);

type StopSignal = 'SIGINT' | 'SIGTERM';

interface Controls {
  simctl(command: string, device: string, ...args: string[]): string;
  app(...args: string[]): void;
  host: {
    pid: number;
    prependListener(signal: StopSignal, listener: () => void): void;
    off(signal: StopSignal, listener: () => void): void;
    listenerCount(signal: StopSignal): number;
    kill(pid: number, signal: StopSignal): void;
  };
}

export async function withDuoApp(
  device: string,
  { simctl, app, host }: Controls,
  run: (signal: AbortSignal) => Promise<void>,
) {
  const size = (...args: string[]) => simctl('ui', device, 'content_size', ...args);
  const original = size().trim();
  if (!sizes.has(original)) throw new Error(`Unexpected simctl content_size: ${JSON.stringify(original)}`);

  const stop = new AbortController();
  let relay: StopSignal | undefined;
  // A synchronous write may still be in progress. Only the finally block may undo it.
  const cancel = (signal: StopSignal) => {
    if (stop.signal.aborted) return;
    // Run first so a once listener still counts before it removes itself.
    if (host.listenerCount(signal) === 1) relay = signal;
    stop.abort(new Error(`Interrupted by ${signal}`));
  };
  const interrupt = () => cancel('SIGINT');
  const terminate = () => cancel('SIGTERM');
  const errors: unknown[] = [];
  const attempt = (action: () => void) => {
    try {
      action();
    } catch (error) {
      errors.push(error);
    }
  };
  let installed = false;
  host.prependListener('SIGINT', interrupt);
  host.prependListener('SIGTERM', terminate);
  try {
    if (original !== 'large') size('large');
    stop.signal.throwIfAborted();
    simctl('install', device, appPath);
    installed = true;
    stop.signal.throwIfAborted();
    await run(stop.signal);
  } catch (error) {
    errors.push(error);
  } finally {
    if (installed) {
      attempt(() => app('fold', 'closed'));
      attempt(() => app('close'));
      attempt(() => simctl('uninstall', device, BUNDLE_ID));
    }
    if (original !== 'large') {
      try {
        size(original);
      } catch (cause) {
        errors.push(new Error(`Failed to restore content_size to ${original} on ${device}`, { cause }));
      }
    }
    host.off('SIGINT', interrupt);
    host.off('SIGTERM', terminate);
    if (relay && !host.listenerCount(relay)) {
      for (const error of errors) {
        if (error === stop.signal.reason || (error instanceof Error && error.cause === stop.signal.reason)) continue;
        console.error(error);
      }
      host.kill(host.pid, relay);
    }
  }
  if (errors.length > 1) throw new AggregateError(errors, 'Duo SwiftUI run and cleanup failed');
  if (errors.length) throw errors[0];
  stop.signal.throwIfAborted();
}

async function main() {
  if (!udid) throw new Error('E2E_IOS_DEVICE is not set (booted iPhone Duo simulator UDID)');
  buildFixtureAndApp();

  await withDuoApp(udid, {
    host: process,
    app: ad,
    simctl: (...args) => execFileSync('xcrun', ['simctl', ...args], {
      encoding: 'utf8',
      stdio: args[0] === 'install' ? 'inherit' : 'pipe',
    }),
  }, async (signal) => {
    const pause = (ms: number) => delay(ms, undefined, { signal });
    const opened = ad('open', BUNDLE_ID);
    if (!opened.ok) throw new Error(`open failed: ${opened.out}`);

    // Ensure folded (cover display) first.
    ad('fold', 'closed');
    await pause(1500);

    const foldedNodes = snapshotNodes();
    const foldedApp = foldedNodes.find((n) => n.type === 'Application' && n.rect)?.rect;
    const foldedSettings = foldedNodes.find((n) => n.type === 'Button' && n.label === 'Settings' && n.rect)?.rect;
    const foldedField = foldedNodes.find((n) => n.type === 'TextField' && n.rect)?.rect;

    if (!foldedApp || !foldedSettings || !foldedField) {
      fail(`folded snapshot missing elements: app=${!!foldedApp} settings=${!!foldedSettings} field=${!!foldedField}`);
    } else {
      // 1. Settings toolbar button must sit below the Duo cover display's right status rail (y >= 100).
      if (foldedSettings.y >= 100) {
        ok(`folded Settings button clear of Duo status rail (y=${foldedSettings.y.toFixed(1)}, x=${foldedSettings.x.toFixed(1)})`);
      } else {
        fail(`folded Settings button obscured by top-right status rail (y=${foldedSettings.y.toFixed(1)} < 100)`);
      }

      // 2. Tap TextField and verify soft keyboard does NOT cover it.
      const tapX = Math.round(foldedField.x + foldedField.width / 2);
      const tapY = Math.round(foldedField.y + foldedField.height / 2);
      const pressed = ad('press', String(tapX), String(tapY));
      if (!pressed.ok) fail(`press TextField failed: ${pressed.out}`);
      await pause(1500);

      const kbNodes = snapshotNodes();
      const kbField = kbNodes.find((n) => n.type === 'TextField' && n.rect)?.rect;
      const kb = kbNodes.find((n) => n.type === 'Keyboard' && n.rect && n.rect.height > 100)?.rect;
      if (!kbField || !kb) {
        fail(`keyboard snapshot missing elements: field=${!!kbField} keyboard=${!!kb}`);
      } else {
        const fieldBottom = kbField.y + kbField.height;
        if (fieldBottom <= kb.y) {
          ok(`folded TextField scrolled above soft keyboard (fieldBottom=${fieldBottom.toFixed(1)} <= keyboardTop=${kb.y.toFixed(1)})`);
        } else {
          fail(`folded TextField covered by keyboard (fieldBottom=${fieldBottom.toFixed(1)} > keyboardTop=${kb.y.toFixed(1)})`);
        }

        // 2b. Tapping the non-input background (header / empty area above Form) must dismiss the keyboard.
        const bgDismiss = ad('press', '200', '40');
        if (!bgDismiss.ok) fail(`background tap failed: ${bgDismiss.out}`);
        await pause(1000);
        const afterDismiss = snapshotNodes();
        const kbStillUp = afterDismiss.find((n) => n.type === 'Keyboard' && n.rect && n.rect.height > 100);
        if (!kbStillUp) {
          ok('tapping background dismissed soft keyboard (scrollsPage = false)');
        } else {
          fail(`tapping background did NOT dismiss soft keyboard (keyboard rect=${JSON.stringify(kbStillUp.rect)})`);
        }
      }
    }

    // 3. Unfold to inner display and verify maxWidth: 700 + margin: '0 auto' centers horizontally.
    const unfolded = ad('fold', 'open');
    if (!unfolded.ok) throw new Error(`fold open failed: ${unfolded.out}`);
    await pause(1800);

    const openNodes = snapshotNodes();
    const openApp = openNodes.find((n) => n.type === 'Application' && n.rect)?.rect;
    const openBtn =
      openNodes.find((n) => n.type === 'Button' && n.label === 'Primary MacBook Pro' && n.rect)?.rect ??
      openNodes.find((n) => n.type === 'Button' && n.label === 'Scan QR Code' && n.rect)?.rect;
    const openSettings = openNodes.find((n) => n.type === 'Button' && n.label === 'Settings' && n.rect)?.rect;
    if (!openApp || !openBtn || !openSettings) {
      fail(`unfolded snapshot missing elements: app=${!!openApp} btn=${!!openBtn} settings=${!!openSettings}`);
    } else {
      const leftGap = openBtn.x;
      const rightGap = openApp.width - (openBtn.x + openBtn.width);
      const diff = Math.abs(leftGap - rightGap);
      if (diff <= 4 && openBtn.width <= 700 && leftGap > 40) {
        ok(
          `unfolded Form horizontally centered (appW=${openApp.width}, btnW=${openBtn.width}, leftGap=${leftGap.toFixed(1)}, rightGap=${rightGap.toFixed(1)})`,
        );
      } else {
        fail(
          `unfolded Form NOT centered (appW=${openApp.width}, btnW=${openBtn.width}, leftGap=${leftGap.toFixed(1)}, rightGap=${rightGap.toFixed(1)}, diff=${diff.toFixed(1)})`,
        );
      }
      if (openSettings.x + openSettings.width < openApp.width - 80) {
        ok(`unfolded Settings button aligned inside centered column (right=${(openSettings.x + openSettings.width).toFixed(1)} / ${openApp.width})`);
      } else {
        fail(`unfolded Settings button pushed into status rail (right=${(openSettings.x + openSettings.width).toFixed(1)} / ${openApp.width})`);
      }
    }
  });

  if (failures.length > 0) {
    throw new Error(`Duo SwiftUI E2E failed (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  }
  console.log('✓ All iPhone Duo SwiftUI E2E regression checks passed.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
