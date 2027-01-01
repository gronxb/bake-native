import assert from 'node:assert/strict';
import { describe, onTestFinished, test } from 'vitest';
import type { DevErrorPayload } from '../dev-symbolicate.ts';
import { createWebErrors } from './web-errors.ts';
import { createWebRunner } from './web-runner.ts';

const error = (message: string, more: Partial<DevErrorPayload> = {}) =>
  ({
    kind: 'runtime',
    title: `Error: ${message}`,
    message,
    target: 'web',
    build: 1,
    frames: [{ functionName: 'App', file: 'src/App.tsx', line: 3, column: 7 }],
    codeFrame: null,
    ...more,
  }) as DevErrorPayload;

/** Reports errors on a clock that only `pass` moves. */
function setup(json: boolean) {
  const events: Record<string, any>[] = [];
  const timers = new Set<{ at: number; run: () => void }>();
  let now = 0;
  const errors = createWebErrors(
    (event) => events.push(event),
    json,
    (run, ms) => {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  );
  const pass = (ms: number) => {
    for (const end = now + ms; ;) {
      const next = [...timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) {
        now = end;
        return;
      }
      now = next.at;
      timers.delete(next);
      next.run();
    }
  };
  /** What was printed since the last call: `full` or the count. */
  const printed = () => events.splice(0).map((e) => (e.event === 'error' ? `full ${e.title}` : (e.count ?? e.message)));
  return { errors, events, timers, pass, printed };
}

describe('createWebErrors', () => {
  test('200 reports of one error print it once and then its count', () => {
    const page = setup(false);
    for (let i = 0; i < 200; i++) page.errors.report(error('boom'));
    assert.equal(page.events.length, 1, 'the first one is printed at once');
    assert.equal(page.events[0].event, 'error');
    assert.match(page.events[0].formatted, /Error: boom/);
    page.events.length = 0;
    page.pass(999);
    assert.deepEqual(page.printed(), []);
    page.pass(1);
    assert.deepEqual(page.printed(), ['web      the same error, 200 times so far: Error: boom']);
    page.pass(600_000);
    assert.deepEqual(page.printed(), [], 'nothing is printed while nothing happens');
    assert.equal(page.timers.size, 0);
  });

  test('with --json an error is one record, and its count another event with the same id', () => {
    const page = setup(true);
    for (let i = 0; i < 200; i++) {
      page.errors.report(error('boom'));
      page.errors.report(error('bang'));
    }
    page.pass(1000);
    const [boom, bang, ...counts] = page.events;
    assert.deepEqual(Object.keys(boom), ['event', 'target', 'kind', 'title', 'formatted', 'payload', 'id']);
    assert.deepEqual(
      [boom.event, boom.title, bang.event, bang.title],
      ['error', 'Error: boom', 'error', 'Error: bang'],
    );
    assert.notEqual(boom.id, bang.id);
    assert.deepEqual(
      counts,
      [boom, bang].map(({ id }) => ({ event: 'errorCount', target: 'web', id, count: 200 })),
    );
  });

  test('the count names the first line of the title', () => {
    const page = setup(false);
    for (let i = 0; i < 2; i++) page.errors.report(error('boom', { title: 'Error: boom\n  more' }));
    page.errors.flush();
    assert.equal(page.events[1].message, 'web      the same error, 2 times so far: Error: boom');
  });

  test('one error is no repeat', () => {
    const page = setup(false);
    page.errors.report(error('boom'));
    page.pass(600_000);
    page.errors.flush();
    assert.deepEqual(page.printed(), ['full Error: boom']);
  });

  test('a different error, place or build is printed in full', () => {
    const page = setup(false);
    const at = (place: object) =>
      error('boom', {
        frames: [
          { functionName: 'App', file: 'src/App.tsx', line: 3, column: 7, ...place },
        ] as DevErrorPayload['frames'],
      });
    const all = [
      error('boom'),
      error('boom', { title: 'TypeError: boom' }),
      error('boom', { message: 'bang' }),
      error('boom', { kind: 'unhandledRejection' }),
      at({ functionName: 'Row' }),
      at({ file: 'src/Row.tsx' }),
      at({ line: 9 }),
      at({ column: 8 }),
      error('boom', { build: 2 }),
    ];
    for (const one of [...all, ...all]) page.errors.report(one);
    assert.equal(page.printed().filter((line) => String(line).startsWith('full')).length, all.length);
    page.errors.flush();
    assert.equal(page.printed().length, all.length, 'each has its own count');
  });

  test('an error that never ends is counted less and less often', () => {
    const page = setup(true);
    const at: number[] = [];
    for (let second = 0; second < 600; second++) {
      page.errors.report(error('boom'));
      page.pass(1000);
      if (page.events.splice(0).some((e) => e.count > 1)) at.push(second);
    }
    assert.ok(at.length > 5 && at.length < 20, `${at.length} counts in ten minutes`);
    const waits = at.slice(1).map((second, i) => second - at[i]);
    assert.deepEqual(
      waits,
      waits.slice().sort((a, b) => a - b),
    );
    assert.ok(waits.at(-1)! <= 61, `the last count came after ${waits.at(-1)} seconds`);
  });

  test('flush prints what waits, once', () => {
    const page = setup(true);
    for (let i = 0; i < 3; i++) page.errors.report(error('boom'));
    page.errors.flush();
    assert.equal(page.timers.size, 0, 'no timer keeps the command alive');
    page.errors.flush();
    page.pass(600_000);
    assert.deepEqual(page.printed(), ['full Error: boom', 3]);
  });

  test('errors with a new text each time do not pile up, and none loses its count', () => {
    const page = setup(true);
    page.errors.report(error('first'));
    for (let i = 1; i < 100; i++) page.errors.report(error(`before ${i}`));
    page.printed();
    page.errors.report(error('first'));
    assert.deepEqual(page.printed(), [], '100 errors are remembered');
    page.errors.report(error('one more'));
    assert.deepEqual(
      page.printed().filter((line) => line === 2),
      [2],
    );
    page.errors.report(error('first'));
    assert.deepEqual(page.printed(), ['full Error: first'], 'the oldest was forgotten');
  });
});

describe('the web runner', () => {
  /** A runner whose page sends one error twice. `counts` is what `bake dev` printed of the repeat by now. */
  async function repeated(json: boolean) {
    const events: Record<string, any>[] = [];
    const runner = await createWebRunner({ root: '/virtual/app', port: 0, json } as never, (event) => {
      if (event.event !== 'serve') events.push(event);
    });
    let open = true;
    const close = async () => {
      if (open) await runner.close();
      open = false;
    };
    onTestFinished(close);
    for (let i = 0; i < 2; i++)
      await fetch(`${runner.url}__bake/symbolicate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'runtime', name: 'Error', message: 'boom', stack: '' }),
      }).then((answer) => answer.json());
    assert.deepEqual(
      events.map((e) => e.event),
      ['error'],
    );
    return { runner, close, counts: () => events.slice(1).map((e) => e.count ?? e.message) };
  }

  test.each([
    [true, 2],
    [false, 'web      the same error, 2 times so far: Error: boom'],
  ])('prints the count that waits before the next build (--json %s)', async (json, count) => {
    const { runner, counts } = await repeated(json);
    const built = runner.build(2, { at: 0, reason: 'save', files: [], structural: false }, {} as never);
    assert.deepEqual(counts(), [count]);
    await built;
  });

  test('prints the count that waits when it closes', async () => {
    const { close, counts } = await repeated(true);
    await close();
    assert.deepEqual(counts(), [2]);
  });
});
