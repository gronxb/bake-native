import assert from 'node:assert/strict';
import { test } from 'vitest';
import { flushPreparedCaughtErrors } from './prepared-errors.js';

test('flushPreparedCaughtErrors invokes callbacks only on ClassComponent fibers with DidCapture and skips user componentDidCatch', () => {
  const seen: string[] = [];
  let userDidCatchRan = false;
  const childBoundary = {
    tag: 1,
    flags: 128,
    updateQueue: {
      callbacks: [
        null,
        'not-a-function',
        function (this: any) {
          seen.push('inner');
          this.componentDidCatch();
        },
      ],
    },
    child: null,
    sibling: null,
  };
  const siblingHealthyClass = {
    tag: 1,
    flags: 0,
    updateQueue: {
      callbacks: [
        () => {
          seen.push('healthy-must-not-run');
        },
      ],
    },
    child: null,
    sibling: null,
  };
  const outerBoundary = {
    tag: 1,
    flags: 128 | 64,
    stateNode: {
      componentDidCatch() {
        userDidCatchRan = true;
      },
    },
    updateQueue: {
      callbacks: [
        function (this: any) {
          seen.push('outer');
          this.componentDidCatch();
        },
      ],
    },
    child: childBoundary,
    sibling: siblingHealthyClass,
  };
  const nonClassWithDidCapture = {
    tag: 13, // SuspenseComponent
    flags: 128,
    updateQueue: {
      callbacks: [
        () => {
          seen.push('suspense-must-not-run');
        },
      ],
    },
    child: outerBoundary,
    sibling: null,
  };

  flushPreparedCaughtErrors(null);
  flushPreparedCaughtErrors(nonClassWithDidCapture);
  assert.deepEqual(seen, ['outer', 'inner']);
  assert.equal(userDidCatchRan, false);
});
