import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/enriched-markdown: the document's text, read as one string from the view that holds it.
// A browser reads it as textContent and the Windows engine joins the inline runs of each paragraph
// (packages/testing/src/windows/text-runs.ts). A phone draws the document in one native text view,
// whose text the test does not read. The rest of the screen is in
// scenarios/enriched-markdown/enriched-markdown.e2e.ts.
test(
  'EnrichedMarkdown shows the whole GFM document and the streamed code as text',
  {
    tags: scenarioTags('enriched-markdown'),
    ...only(
      ['web', 'windows'],
      "a phone's markdown is one native text view the test does not read; macOS: @e2e-dev/desktop 0.1.1 gives a group the text of its children only for a row, cell, tree item, option or list item, and joins inline runs with a space",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'enriched-markdown');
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
    for (let step = 0; step < 3; step++) await screen.getByTestId('stream-step-btn').tap();
    await expect(screen.getByTestId('md-streaming')).toContainText('fetch("/v1/runs/stream")');
  },
);
