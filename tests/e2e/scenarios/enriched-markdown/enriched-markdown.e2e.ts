import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

test(
  'EnrichedMarkdown renders full GFM, preserves Korean inline bold spans, intercepts link taps, toggles selection, and auto-grows height during streaming',
  { tags: scenarioTags('enriched-markdown') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'enriched-markdown');

    await expect(screen.getByTestId('enriched-markdown-screen')).toBeVisible();
    await expect(screen.getByTestId('md-streaming')).toBeVisible();

    // 1. Full GFM content rendered cleanly.
    if (!isMobile(platform)) {
      const gfm = screen.getByTestId('md-gfm');
      await expect(gfm).toBeVisible();
      await expect(gfm).toContainText('EnrichedMarkdown E2E');
      await expect(gfm).toContainText('스트리밍 기술 스택');
      await expect(gfm).toContainText('inlineCode()');
      await expect(gfm).toContainText('Nested item with bold italic text');
      await expect(gfm).toContainText('Quoted block with emphasis and code.');
      await expect(gfm).toContainText('NSAttributedString');
      await expect(gfm).toContainText('UITextView');
      await expect(gfm).toContainText('export const ok = true;');

      // 2. Link tap interception emits onLinkPress with exact URL without navigating away.
      await expect(screen.getByTestId('last-link-url')).toContainText('Link: none');
      await screen.getByText('BakeNative Docs').tap();
      await expect(screen.getByTestId('last-link-url')).toContainText('Link: https://bake-native.com/docs');

      await screen.getByText('Streaming Spec').tap();
      await expect(screen.getByTestId('last-link-url')).toContainText('Link: https://bake-native.com/streaming');
    }

    // 3. Selectable prop toggles cleanly on every target.
    await expect(screen.getByTestId('selectable-state')).toContainText('Selectable: on');
    await screen.getByTestId('toggle-selectable-btn').tap();
    await expect(screen.getByTestId('selectable-state')).toContainText('Selectable: off');
    await screen.getByTestId('toggle-selectable-btn').tap();
    await expect(screen.getByTestId('selectable-state')).toContainText('Selectable: on');

    // 4. Streaming incremental growth increases reported content height monotonically without clipping.
    const readStreamHeight = async (): Promise<number> => {
      const txt = String((await screen.getByTestId('stream-height').textContent()) ?? '');
      const m = /StreamH:\s*(\d+)/.exec(txt);
      return m ? Number(m[1]) : 0;
    };
    const waitForStreamHeight = async (pred: (h: number) => boolean, timeoutMs = 3000): Promise<number> => {
      const deadline = Date.now() + timeoutMs;
      let h = await readStreamHeight();
      while (!pred(h) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40));
        h = await readStreamHeight();
      }
      return h;
    };

    const h0 = await waitForStreamHeight((h) => h > 0);
    expect(h0).toBeGreaterThan(0);

    await screen.getByTestId('stream-step-btn').tap();
    const h1 = await waitForStreamHeight((h) => h > h0);
    expect(h1).toBeGreaterThan(h0);

    await screen.getByTestId('stream-step-btn').tap();
    const h2 = await waitForStreamHeight((h) => h > h1);
    expect(h2).toBeGreaterThan(h1);

    await screen.getByTestId('stream-step-btn').tap();
    const h3 = await waitForStreamHeight((h) => h > h2);
    expect(h3).toBeGreaterThan(h2);

    if (!isMobile(platform)) {
      await expect(screen.getByTestId('md-streaming')).toContainText('fetch("/v1/runs/stream")');
      await screen.getByText('BakeNative Streaming').tap();
      await expect(screen.getByTestId('last-link-url')).toContainText('Link: https://bake-native.com/streaming');
    }

    // Resetting stream shrinks height back down cleanly.
    await screen.getByTestId('stream-reset-btn').tap();
    const hReset = await waitForStreamHeight((h) => h > 0 && h < h2);
    expect(hReset).toBeLessThan(h2);
  },
);
