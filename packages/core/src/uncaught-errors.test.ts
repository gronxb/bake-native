import assert from 'node:assert/strict';
import { test } from 'vitest';
import { trackUnhandledRejections } from './uncaught-errors.js';

type Tracker = { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void };

function runtime() {
  const errors: unknown[][] = [];
  let tracker: Tracker | undefined;
  const g = {
    console: { error: (...args: unknown[]) => errors.push(args) },
    HermesInternal: { enablePromiseRejectionTracker: (options: Tracker) => (tracker = options) },
  };
  return { g, errors, tracker: () => tracker };
}

test('a debug core reports unhandled rejections to the error overlay only', () => {
  const { g, errors, tracker } = runtime();
  const reported: unknown[][] = [];
  trackUnhandledRejections(g, (kind: string, e: unknown) => reported.push([kind, e]));
  const error = new Error('rejected');
  tracker()!.onUnhandled(1, error);
  assert.deepEqual(reported, [['unhandledRejection', error]]);
  assert.deepEqual(errors, []);
});

test('a release core logs an unhandled rejection with its raw stack, as Chromium words it', () => {
  const { g, errors, tracker } = runtime();
  trackUnhandledRejections(g, undefined);
  assert.equal(tracker()?.allRejections, true);
  const error = new Error('rejected');
  error.stack = 'Error: rejected\n    at explodeHere (address at chunks/app-main.hbc:1:53222)';
  tracker()!.onUnhandled(1, error);
  tracker()!.onUnhandled(2, 'plain');
  assert.deepEqual(errors, [
    ['Uncaught (in promise) Error: rejected\n    at explodeHere (address at chunks/app-main.hbc:1:53222)'],
    ['Uncaught (in promise) plain'],
  ]);
});

test('a runtime without a rejection tracker is left alone', () => {
  assert.doesNotThrow(() => trackUnhandledRejections({}, undefined));
});
