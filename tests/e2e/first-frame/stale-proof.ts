import assert from 'node:assert/strict';
import { computeHbcIdentity, decodeBaked } from '@bake-native/core/host';

/** What the brownfield app reports about one open (`-BakeE2EReport 1`, Documents/bake-e2e.json). */
export interface OpenReport {
  /** The folder of the bundle that was opened. */
  bundle: string;
  /** The snapshot file the root read; empty when there was none. */
  bundleFrame: string;
  /** `adopted`: the first screen came from the snapshot. `mounted`: the snapshot was not used. */
  phase: string;
}

export interface BundleFiles {
  frame: Uint8Array;
  hbc: Uint8Array;
}

/** The root read `bundle`'s frame.baked, and used it (`adopted`) or refused it (`mounted`). */
export function assertOpen(name: string, report: OpenReport, bundle: string, phase: 'adopted' | 'mounted') {
  assert.equal(report.bundle, bundle, `${name}: the report is of ${report.bundle}`);
  assert.equal(report.bundleFrame, 'frame.baked', `${name}: the root read no frame.baked ("${report.bundleFrame}")`);
  assert.equal(report.phase, phase, `${name}: the snapshot was ${report.phase}, not ${phase}`);
}

/**
 * `stale` holds a whole snapshot that differs from a good one only in the code beside it: it decodes, it
 * is the file of build A (`own`, where the root adopts it), and it names A's app.hbc, not the one here.
 */
export function assertOtherCode(name: string, stale: BundleFiles, own: BundleFiles) {
  const { hbcIdentity } = decodeBaked(stale.frame).header;
  const [here, ownCode] = [stale.hbc, own.hbc].map(computeHbcIdentity);
  assert.ok(here !== 0n && ownCode !== 0n, `${name}: an app.hbc without an identity`);
  assert.equal(hbcIdentity, ownCode, `${name}: frame.baked does not name build A's app.hbc`);
  assert.notEqual(hbcIdentity, here, `${name}: frame.baked names the app.hbc beside it, so it is not stale`);
  assert.ok(Buffer.from(stale.frame).equals(own.frame), `${name}: frame.baked is not the file of build A`);
}
