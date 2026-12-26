import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLES } from '@bake-native/testing/targets';
import type { Device } from '@e2e-dev/mobile';
import { expect } from 'e2e';

interface UIKitNode {
  kind: string;
  label?: string;
  traits: string[];
  level?: number;
  containerType?: string;
  /** Containers only, in window coordinates. */
  frame?: { x: number; y: number; width: number; height: number };
  children?: UIKitNode[];
}

function flatten(nodes: UIKitNode[]): UIKitNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);
}

// XCTest omits header traits and heading levels. Read the visible UIKit elements
// from Brownfield's in-process VoiceOver walk on the same simulator as the test.
export async function iosAccessibility(device: Device) {
  const state = await device.unstable_raw.client.command.appState();
  if (state.platform !== 'ios' || !state.device_udid) throw new Error('Expected a bound iOS simulator');
  const set = state.ios_simulator_device_set;
  const simctl = (...args: string[]) =>
    execFileSync('xcrun', ['simctl', ...(set ? ['--set', set] : []), ...args], { encoding: 'utf8' }).trim();
  const data = simctl('get_app_container', state.device_udid, BUNDLES.iosBrownfield, 'data');
  const path = join(data, 'Documents/bake-e2e-a11y.json');
  rmSync(path, { force: true });
  simctl('spawn', state.device_udid, 'notifyutil', '-p', 'com.bakenative.e2e.a11y');
  await expect.poll(() => existsSync(path)).toBe(true);
  return flatten(JSON.parse(readFileSync(path, 'utf8')).host);
}
