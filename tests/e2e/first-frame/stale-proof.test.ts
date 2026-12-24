import { TAG_ID, computeHbcIdentity, encodeBaked } from '@bake-native/core/host';
import { expect, test } from 'vitest';
import { assertOpen, assertOtherCode } from './stale-proof.ts';

// An app.hbc's identity is in its last 20 bytes.
const code = (text: string) => new TextEncoder().encode(text.padStart(40, '.'));
const [a, b] = [code('build A'), code('build B')];
const frameOf = (hbc: Uint8Array, text = 'Starter') =>
  encodeBaked({ children: [{ kind: TAG_ID.Text, text }] }, { hbcIdentity: computeHbcIdentity(hbc) });
const own = { frame: frameOf(a), hbc: a };

test("build A's snapshot beside build B's code is stale", () => {
  expect(() => assertOtherCode('stale', { frame: frameOf(a), hbc: b }, own)).not.toThrow();
});

test.each([
  ['64 zero bytes', new Uint8Array(64), b, 'too short'],
  ['200 zero bytes', new Uint8Array(200), b, 'magic mismatch'],
  ['a file cut after the header', frameOf(a).slice(0, 90), b, 'out of bounds'],
  ['a snapshot of the code beside it', frameOf(b), b, "does not name build A's app.hbc"],
  ["build A's own pair", frameOf(a), a, 'so it is not stale'],
  ['another snapshot of build A', frameOf(a, 'Other'), b, 'is not the file of build A'],
  ['an app.hbc without an identity', frameOf(a), new Uint8Array(4), 'without an identity'],
])('%s is no proof', (_, frame, hbc, message) => {
  expect(() => assertOtherCode('stale', { frame, hbc }, own)).toThrow(message);
});

test('an open counts only for its bundle, its file and the expected phase', () => {
  const report = { bundle: 'stale', bundleFrame: 'frame.baked', phase: 'mounted' };
  expect(() => assertOpen('open-1', report, 'stale', 'mounted')).not.toThrow();
  expect(() => assertOpen('open-1', { ...report, bundleFrame: '' }, 'stale', 'mounted')).toThrow('read no frame.baked');
  expect(() => assertOpen('open-1', { ...report, bundle: 'app' }, 'stale', 'mounted')).toThrow('the report is of app');
  expect(() => assertOpen('open-1', report, 'stale', 'adopted')).toThrow('was mounted, not adopted');
});
