/*
The Signal pointer dispatcher owes each move listener the original points
in order. This checks the samples returned by getCoalescedEvents() when
dispatchFromNative delivers a move.

    move.getCoalescedEvents() // → [a, b, c] for one delivery ending at c
    move.getCoalescedEvents() // → [c] for a single point

A flick can cross its entire velocity window during a main-thread stall.
The host sends the earlier points in a byte buffer and the last as the
ordinary event. Losing even one point can change the release velocity.

For every pointermove, the last sample matches the delivered coordinates
and timestamp. For every stream, concatenating the lists gives the input
points in order (Pointer Events 3 §10.1 and UIKit coalescedTouches).
The model reads the original points before packing. The driver observes
the listener once per delivery, including singleton and repeated samples.
UIKit collection itself is covered by CoalescedPointerTests.
*/
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

type Point = [number, number, number];
type Stream = Point[][];
const flick: Point[] = Array.from({ length: 26 }, (_, i) => {
  const t = 150 + 8 * i;
  return [Math.max(0, t - 250) * 0.7894, 400 - t, t];
});
const histories = {
  enumerated: [[flick], [flick.slice(0, 1), flick.slice(1)], [flick.slice(0, 2), [flick[2], flick[2]]]],
  states: ['single', 'batch'],
};
const reached = (stream: Stream) => stream.map((points) => (points.length === 1 ? 'single' : 'batch'));
const label = (stream: Stream) => stream.map((points) => points.length).join('+');
const authority = 'UIKit UIEvent.coalescedTouches(for:) and Pointer Events 3 §10.1';
const limits = 'One touch, up to 26 points per delivery, no capture changes.';

function deliver(stream: Stream, observe: (name: string, value: unknown) => void) {
  const host = createMockHost();
  const session = createSignalSession(host);
  const element = (id: number) => ({ id });
  const point = (e: PointerEvent) => [e.clientX, e.clientY, e.timeStamp];
  const root = {
    dispatchEvent(_: number, e: PointerEvent) {
      const samples = e.getCoalescedEvents?.() ?? [];
      observe('move', {
        parent: point(e),
        samples: samples.map(point),
        fields: samples.map((s) => [
          s.type,
          s.target === e.target,
          s.pointerId,
          s.pointerType,
          s.isPrimary,
          s.button,
          s.buttons,
          s.x,
          s.y,
          s.pageX,
          s.pageY,
          s.bubbles,
          s.cancelable,
          s.getCoalescedEvents?.(),
        ]),
      });
    },
  };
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
    for (const points of stream) {
      const [clientX, clientY, timeStamp] = points.at(-1)!;
      const coalesced =
        points.length > 1 ? new Uint8Array(new Float64Array(points.slice(0, -1).flat()).buffer) : undefined;
      session.dispatchFromNative(root, element, null, host.key(session.nodes.get(1).handle), 'pointermove', 0, {
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: -1,
        buttons: 1,
        clientX,
        clientY,
        pageX: clientX + 8,
        pageY: clientY + 16,
        timeStamp,
        coalesced,
      });
    }
  } catch (error) {
    observe('error', String(error));
  } finally {
    session.dispose();
  }
}

type Move = { parent: Point; samples: Point[]; fields: unknown[][] };
oracleProperty<Stream, Point[]>({
  id: 'pointer-final-sample',
  owns: ['packages/core/src/signal/coalesced-pointer.js#moveSamples'],
  law: {
    statement: 'For every pointermove, the last sample equals the parent coordinates and timestamp.',
    authority,
    limits,
  },
  histories,
  label,
  reached,
  driver: deliver,
  model: (stream) => stream.map((points) => points.at(-1)!),
  check(_, trace, expected) {
    return (
      differs(
        'move',
        'parent',
        trace.map((o) => (o.value as Move).parent),
        expected,
      ) ??
      differs(
        'move',
        'last',
        trace.map((o) => (o.value as Move).samples?.at(-1)),
        expected,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'use the callback time on the parent',
      law: 'parent',
      history: { enumerated: '26' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { ...(o.value as Move), parent: [78.94, 50, 351] } })),
    },
  ],
});

oracleProperty<Stream, { samples: Stream; fields: unknown[][][] }>({
  id: 'pointer-sample-stream',
  owns: ['packages/core/src/signal/coalesced-pointer.js#moveSamples'],
  law: {
    statement: 'For every delivered stream, the coalesced samples reproduce the input points in order.',
    authority,
    limits,
  },
  histories,
  label,
  reached,
  driver: deliver,
  model: (stream) => ({
    samples: stream,
    fields: stream.map((points) =>
      points.map(([x, y]) => ['pointermove', true, 7, 'touch', true, -1, 1, x, y, x + 8, y + 16, false, false, []]),
    ),
  }),
  check(_, trace, expected) {
    return (
      differs(
        'move',
        'stream',
        trace.map((o) => (o.value as Move).samples),
        expected.samples,
      ) ??
      differs(
        'move',
        'fields',
        trace.map((o) => (o.value as Move).fields),
        expected.fields,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'drop the first sample',
      law: 'stream',
      history: { enumerated: '26' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { samples: (o.value as Move).samples.slice(1) } })),
    },
  ],
});
