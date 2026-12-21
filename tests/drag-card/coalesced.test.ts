import assert from 'node:assert/strict';
import { test } from 'vitest';
import { recordMove, releaseVelocity, type Sample } from '../../examples/drag-card/src/velocity.ts';
import { createMockHost } from '../../packages/core/src/signal/mock-host.js';
import { createSignalSession } from '../../packages/core/src/signal/signal-driver.js';

test('a 200 ms stall preserves flick velocity in a single move callback', () => {
  const host = createMockHost();
  const session = createSignalSession(host);
  const samples: Sample[] = [{ x: 0, t: 150 }];
  let moves = 0;
  const root = {
    dispatchEvent(_: number, event: PointerEvent) {
      moves++;
      recordMove(samples, event);
    },
  };
  const element = (id: number) => ({ id });
  try {
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'pointermove', listener: { id: 1 } },
        ],
      },
      root,
      element,
    );
    const points = Array.from({ length: 25 }, (_, i) => {
      const t = 150 + 8 * i;
      return [Math.max(0, t - 250) * 0.7894, 400 - t, t];
    });
    session.dispatchFromNative(root, element, null, host.key(session.nodes.get(1).handle), 'pointermove', 0, {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 78.94,
      clientY: 50,
      timeStamp: 350,
      coalesced: new Uint8Array(new Float64Array(points.flat()).buffer),
    });
    assert.equal(moves, 1);
    samples.push({ x: 78.94, t: 350 });
    assert.equal(releaseVelocity(samples).toFixed(4), '0.7894');
    assert.equal(releaseVelocity(samples.slice(-2)), 0, 'the last move and up alone snap back');
  } finally {
    session.dispose();
  }
});
