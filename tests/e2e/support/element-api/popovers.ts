import { expect } from 'e2e';
import type { Fixtures } from '../../scenarios.ts';

// examples/element-api places a popover with @floating-ui/core from the boxes its anchor and the
// page report (getBoundingClientRect), and logs the result: `<id>: <placement> at <x>,<y> in
// <page width>`. The popover is 200 wide plus its padding and border, and is kept 8px off an edge.
const POPOVER_WIDTH = 218;
const EDGE = 8;
const ANCHORS = [
  ['Top left', 'tl', 'bottom-start'],
  ['Top right', 'tr', 'bottom-start'],
  ['Bottom left', 'bl', 'top-start'],
  ['Bottom right', 'br', 'top-start'],
] as const;

/** Opens the popover of each corner anchor: it is below a top anchor and above a bottom one, on
 *  screen as in the log; a left one starts at its anchor, a right one is shifted inside the edge. */
export async function expectPopoversPlaced(screen: Fixtures['screen']) {
  const placed: Record<string, { x: number; pageWidth: number }> = {};
  for (const [label, id, placement] of ANCHORS) {
    const anchor = screen.getByRole('button', label);
    await anchor.tap();
    const title = screen.getByText(`Placement: ${placement}`, { exact: true });
    await expect(title).toBeVisible();
    const line = screen.getByText(new RegExp(`^${id}: ${placement} at -?\\d+,-?\\d+ in \\d+$`));
    await expect(line).toBeVisible();
    const [, x, pageWidth] = /at (-?\d+),-?\d+ in (\d+)$/.exec((await line.textContent())!)!;
    placed[id] = { x: Number(x), pageWidth: Number(pageWidth) };

    const anchorBox = (await anchor.boundingBox())!;
    const titleBox = (await title.boundingBox())!;
    if (placement === 'bottom-start')
      expect(titleBox.y, `${id}: the popover is below its anchor`).toBeGreaterThanOrEqual(
        anchorBox.y + anchorBox.height,
      );
    else
      expect(titleBox.y + titleBox.height, `${id}: the popover is above its anchor`).toBeLessThanOrEqual(anchorBox.y);

    await screen.getByRole('button', 'Close').tap();
    await expect(title).toBeHidden();
  }
  expect(placed.tl.x, 'the top left popover starts at its anchor').toBe(16);
  expect(placed.bl.x, 'the bottom left popover starts at its anchor').toBe(16);
  for (const id of ['tr', 'br'])
    expect(placed[id].x + POPOVER_WIDTH + EDGE, `${id}: shifted to ${EDGE}px inside the right edge`).toBe(
      placed[id].pageWidth,
    );
}
