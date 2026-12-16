import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from '@e2e-dev/mobile';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect } from 'e2e';
import { iosDevice } from '../ios-target';
import { chatScrollRect, emptyBands } from './coverage.ts';

// A measurement (pipeline.pretext-chat-ios.config.ts). examples/pretext's 10k chat in the
// brownfield catalog app, the Octane row and the React row:
// 10,000 messages in one inner scroll container, only the rows near
// the viewport made, in 96 slots rebound as it scrolls. Wherever the user scrolls to, the visible
// part of the container shows rows: no empty band taller than the 6 px gap between two rows
// (MAX_BAND allows for rounding and the list's 8 px margin at either end).
// - fast flings down the list;
// - a jump to the end (the app's inner scroll hook, as a user's scroll);
// - from the end, fast flings back up.
// Judged from the app's own capture of the screen (`com.bakenative.e2e.dump`: the BakeNative view
// as drawn, and the laid-out tree that gives the container's box).
//   ios  examples/ios-brownfield (Debug; build-octane.sh, then build and install the app on
//        E2E_IOS_DEVICE)
// Artifacts: .e2e/pretext-chat/<renderer>-<case>.png (the capture each check read).

const ROWS = [
  { renderer: 'octane', screen: 'pretext' },
  { renderer: 'react', screen: 'react/pretext' },
];
/** The tallest empty band the chat may show, in CSS px. */
const MAX_BAND = 12;
const OUT = '.e2e/pretext-chat';

function simctl(...args: string[]) {
  return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' }).trim();
}

async function poll<T>(read: () => T, ready: (value: T) => boolean, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (ready(value)) return { value, settled: true };
    if (Date.now() >= deadline) return { value, settled: false };
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** The app's e2e files and hooks (examples/ios-brownfield OctaneScreens.swift, `E2E`). */
function app() {
  const udid = iosDevice();
  const documents = join(simctl('get_app_container', udid, BUNDLES.iosBrownfield, 'data'), 'Documents');
  const file = (name: string) => join(documents, name);
  const json = (name: string) => {
    try {
      return JSON.parse(readFileSync(file(name), 'utf8'));
    } catch {
      return null;
    }
  };
  const notify = (name: string) => simctl('spawn', udid, 'notifyutil', '-p', `com.bakenative.e2e.${name}`);
  return {
    state: () => json('bake-e2e.json'),
    clearState: () => rmSync(file('bake-e2e.json'), { force: true }),
    /** The view as drawn now and the laid-out tree. */
    async dump() {
      for (const f of ['bake-e2e-dump.json', 'bake-e2e-view.png']) rmSync(file(f), { force: true });
      notify('dump');
      const done = await poll(
        () => json('bake-e2e-dump.json'),
        (d) => d !== null && existsSync(file('bake-e2e-view.png')),
        10000,
      );
      if (!done.settled) throw new Error('the app wrote no dump');
      return { dump: done.value, png: file('bake-e2e-view.png') };
    },
    /** Scrolls the chat's container to `y` as a user would (clamped to its end). */
    async scrollTo(y: number) {
      const seq = this.state()?.innerScrollSeq ?? 0;
      writeFileSync(file('bake-e2e-inner-scroll.json'), JSON.stringify({ 'chat-scroll': [0, y] }));
      notify('innerscroll');
      const r = await poll(
        () => this.state(),
        (s) => (s?.innerScrollSeq ?? 0) > seq,
      );
      if (!r.settled || r.value.innerScrollMissing?.length)
        throw new Error(`the chat did not scroll: ${JSON.stringify(r.value)}`);
    },
  };
}

type App = ReturnType<typeof app>;

/** The chat on screen with all its messages prepared. Returns the container's box in window points. */
async function openChat(device: any, screen: any, hooks: App, row: (typeof ROWS)[number]) {
  hooks.clearState();
  await device.openApp(BUNDLES.iosBrownfield, {
    relaunch: true,
    launchArguments: ['-BakeE2EOpen', row.screen, '-BakeE2ENoTransitions', '1'],
  });
  const up = await poll(
    () => hooks.state(),
    (s) => s?.phase === 'adopted' || s?.phase === 'mounted',
    30000,
  );
  if (!up.settled) throw new Error(`${row.screen} did not start: ${JSON.stringify(up.value)}`);
  await screen.getByText('10k chat', { exact: true }).tap();
  await screen.getByText('10,000 / 10,000 prepared', { exact: false }).waitFor({ timeout: 30000 });
  const { dump } = await hooks.dump();
  const rect = chatScrollRect(dump.tree?.nodes ?? []);
  if (!rect) throw new Error('no chat list in the layout');
  const [vx, vy] = dump.viewportInWindow;
  return { x: vx + rect[0], y: vy + rect[1], width: rect[2], height: rect[3] };
}

/** Fast flings over the container (`up`: the finger moves up, toward the end of the list). */
async function fling(
  screen: any,
  box: { x: number; y: number; width: number; height: number },
  dir: 'up' | 'down',
  count: number,
) {
  const x = box.x + box.width / 2;
  const [near, far] = [box.y + box.height * 0.8, box.y + box.height * 0.2];
  for (let i = 0; i < count; i++) {
    const [from, to] = dir === 'up' ? [near, far] : [far, near];
    await screen.swipe({ from: { x, y: from }, to: { x, y: to }, duration: 60 });
  }
}

/** Once the scroll has come to rest (two captures in a row the same), the chat's empty bands. */
async function bands(hooks: App, name: string) {
  let last = '';
  let shot = await hooks.dump();
  for (let i = 0; i < 20; i++) {
    const bytes = readFileSync(shot.png).toString('base64');
    if (bytes === last) break;
    last = bytes;
    await new Promise((r) => setTimeout(r, 300));
    shot = await hooks.dump();
  }
  mkdirSync(OUT, { recursive: true });
  const kept = join(OUT, `${name}.png`);
  copyFileSync(shot.png, kept);
  const rect = chatScrollRect(shot.dump.tree?.nodes ?? []);
  if (!rect || statSync(kept).size === 0) throw new Error(`${name}: no chat in the capture`);
  return { ...emptyBands(kept, rect, shot.dump.scale), capture: kept };
}

for (const row of ROWS) {
  describe(`pretext 10k chat (${row.renderer})`, () => {
    test(`${row.renderer}: rows fill the chat after fast flings`, async ({ device, screen }: any) => {
      const hooks = app();
      const box = await openChat(device, screen, hooks, row);

      await fling(screen, box, 'up', 8);

      const r = await bands(hooks, `${row.renderer}-flings`);
      expect(r.longest, `empty bands ${JSON.stringify(r.bands)} (${r.capture})`).toBeLessThanOrEqual(MAX_BAND);
    });

    test(`${row.renderer}: rows fill the chat at its end`, async ({ device, screen }: any) => {
      const hooks = app();
      await openChat(device, screen, hooks, row);

      await hooks.scrollTo(1e9);

      const r = await bands(hooks, `${row.renderer}-end`);
      expect(r.longest, `empty bands ${JSON.stringify(r.bands)} (${r.capture})`).toBeLessThanOrEqual(MAX_BAND);
    });

    test(`${row.renderer}: rows fill the chat after flinging back up from its end`, async ({ device, screen }: any) => {
      const hooks = app();
      const box = await openChat(device, screen, hooks, row);
      await hooks.scrollTo(1e9);

      await fling(screen, box, 'down', 8);

      const r = await bands(hooks, `${row.renderer}-back-up`);
      expect(r.longest, `empty bands ${JSON.stringify(r.bands)} (${r.capture})`).toBeLessThanOrEqual(MAX_BAND);
    });
  });
}
