import assert from 'node:assert/strict';
import { expect, test } from 'e2e';

// One file, four targets (pipeline.inspect.config.ts): examples/inspect on web, Windows, macOS and the
// iOS simulator. Time
// moves only when the test says so (clock), the API answer is the test's (net), and the result
// is read from the screen like any e2e test. @bake-native/testing gives both targets the same
// fixtures: on web a fake clock and e2e.com's browser.route; on Windows `bake inspect`.

const GREETING = 'https://api.example.com/greeting';

test('ticker on a driven clock, a mocked greeting, perf', async ({ app, screen, clock, net, perf }) => {
  await net.route('*/greeting', { fulfill: { json: { message: 'Hello, BakeNative' } } });
  await app.open();
  // The first frames and effects (the interval starts within them, on web at the first frame).
  await clock.advance(100);
  await expect(screen.getByTestId('ticks')).toHaveText('Ticks: 0');

  // Three seconds of virtual time: exactly three ticks, however long the machine takes.
  await clock.advance(3000);
  await expect(screen.getByTestId('ticks')).toHaveText('Ticks: 3');
  // settle runs the timers due within its budget: the next tick, one second on.
  await clock.settle({ maxMs: 1000 });
  await expect(screen.getByTestId('ticks')).toHaveText('Ticks: 4');

  await screen.getByRole('button', 'Load greeting').tap();
  await clock.until({ text: 'Hello, BakeNative' });
  await expect(screen.getByTestId('greeting')).toHaveText('Hello, BakeNative');
  await expect(screen.getByTestId('status')).toHaveText('Loaded');
  // The clock did not run on its own while the request was answered.
  await expect(screen.getByTestId('ticks')).toHaveText('Ticks: 4');

  const requests = await net.requests();
  assert.deepEqual(
    requests.filter((r) => r.routed).map((r) => [r.method, r.url]),
    [['GET', GREETING]],
  );

  const snapshot = await perf.snapshot();
  assert.ok(['web', 'windows', 'macos', 'ios-sim'].includes(snapshot.platform), JSON.stringify(snapshot));
});

test('an aborted request shows the failure', async ({ app, screen, clock, net }) => {
  await net.route('*/greeting', 'abort');
  await app.open();
  await clock.advance(100);
  await screen.getByRole('button', 'Load greeting').tap();
  await clock.until({ text: 'Failed:' });
  await expect(screen.getByTestId('status')).toHaveText(/^Failed: /);
  await net.unroute('*/greeting');
  await net.route('*/greeting', { fulfill: { json: { message: 'Second try' } } });
  await screen.getByRole('button', 'Load greeting').tap();
  await clock.until({ text: 'Second try' });
  await expect(screen.getByTestId('greeting')).toHaveText('Second try');
});
