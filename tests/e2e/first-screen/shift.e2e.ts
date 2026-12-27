import assert from 'node:assert/strict';
import { expect, test } from 'e2e';

// First screen → first commit → the update with the real values (pipeline.first-screen.config.ts).
// The first commit is the first screen: nothing moves (0 px, a contract). The effect's update
// moves the footer down two rows: measured and recorded, not a failure.

test(
  'macOS: the first commit moves nothing; the update after it is measured',
  { platforms: ['macos'] },
  async ({ screen, launch }: any) => {
    await expect(screen.getByText('Paper filters')).toBeVisible();
    const a = await launch.adoption();
    assert.ok(a, 'the root showed no first screen');
    assert.equal(a.phase, 'Adopted', `phase ${a.phase}: ${a.mismatch}`);
    assert.equal(a.mismatch, '', a.mismatch);
    assert.equal(a.first_commit_shift, 0, `the first commit moved views by ${a.first_commit_shift} px`);
    assert.equal(typeof a.settle_shift, 'number', `no settle shift reported: ${JSON.stringify(a)}`);
    // Two rows (44 px and their borders) and their 8 px gaps come in: the footer moves 108 px.
    console.log(`first-screen shift: first commit ${a.first_commit_shift} px, settle ${a.settle_shift} px`);
    assert.ok(a.settle_shift > 0, 'the update with the real rows moved nothing');
  },
);

test('web: the layout shifts the page records', { platforms: ['web'] }, async ({ app, screen, browser }: any) => {
  await app.open('/');
  await expect(screen.getByText('Paper filters')).toBeVisible();
  const shifts = await browser.evaluate(
    () =>
      new Promise((resolve) => {
        const seen: number[] = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as any[]) seen.push(e.value);
        }).observe({ type: 'layout-shift', buffered: true });
        setTimeout(() => resolve(seen), 300);
      }),
  );
  console.log(`web layout shifts: ${JSON.stringify(shifts)}`);
});
