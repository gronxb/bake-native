import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/popover-backdrop: a `backdrop-filter: blur(20px)` element flush over a solid dark colored
// box (#1d4ed8) on a white page must keep uniform color right up to all four border edges instead
// of bleeding white inward from pixels outside the blurred element's border box.

type Rgb = { r: number; g: number; b: number };

function pixelAt(png: PNG, x: number, y: number): Rgb {
  const cx = Math.min(png.width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(png.height - 1, Math.max(0, Math.round(y)));
  const i = (cy * png.width + cx) * 4;
  return { r: png.data[i], g: png.data[i + 1], b: png.data[i + 2] };
}

function findBlueBoxBounds(
  png: PNG,
  yStart: number,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = png.width;
  let minY = png.height;
  let maxX = -1;
  let maxY = -1;
  const startY = Math.min(png.height, Math.max(0, Math.floor(yStart)));
  for (let y = startY; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      const r = png.data[i];
      const b = png.data[i + 2];
      // Matches #1d4ed8 both unbleached (b - r ~= 187) and with white edge bleed (b - r ~= 47..93).
      if (b > 150 && b - r > 35) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null;
}

test(
  'backdrop-filter blur edges do not bleed white from outside the element border box',
  { tags: [...scenarioTags('popover-backdrop'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'popover-backdrop');
    const toggle = screen.getByRole('button', 'Toggle glass reveal');
    await expect(toggle).toBeVisible();

    const toggleBox = (await toggle.boundingBox())!;
    const yStart = toggleBox.y + toggleBox.height;

    const png = PNG.sync.read(readFileSync(await app.screenshot('backdrop-edge-bleed')));
    const box = findBlueBoxBounds(png, yStart);
    expect(box, 'expected solid #1d4ed8 edge-bleed box to render below Toggle glass reveal').not.toBeNull();
    const { minX, minY, maxX, maxY } = box!;
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    expect(width, `expected edge-bleed box width >= 120 px (got ${width})`).toBeGreaterThanOrEqual(120);
    expect(height, `expected edge-bleed box height >= 48 px (got ${height})`).toBeGreaterThanOrEqual(48);

    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);
    const inset = 3;
    const center = pixelAt(png, cx, cy);
    expect(
      center.b - center.r,
      `center of #1d4ed8 box must stay deep blue (got rgb(${center.r}, ${center.g}, ${center.b}))`,
    ).toBeGreaterThanOrEqual(100);

    const edges: Array<[string, Rgb]> = [
      ['left', pixelAt(png, minX + inset, cy)],
      ['right', pixelAt(png, maxX - inset, cy)],
      ['top', pixelAt(png, cx, minY + inset)],
      ['bottom', pixelAt(png, cx, maxY - inset)],
    ];
    for (const [side, edge] of edges) {
      const dr = Math.abs(edge.r - center.r);
      const dg = Math.abs(edge.g - center.g);
      const db = Math.abs(edge.b - center.b);
      expect(
        Math.max(dr, dg, db),
        `${side} edge rgb(${edge.r},${edge.g},${edge.b}) must match center rgb(${center.r},${center.g},${center.b}) without white bleed (max channel delta=${Math.max(dr, dg, db)})`,
      ).toBeLessThanOrEqual(12);
    }
  },
);
