import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssScale } from '../../support/css-box.ts';

// Responsive masonry <List layout="masonry" /> showcase (Octane & React):
// - Card 0 is tall (210px media) and Card 1 is short (108px media), so Card 2 packs underneath
//   Card 1 in column 1 (shortest-column placement) rather than starting a uniform row below Card 0.
// - Tapping Card 1 expands its caption inside column 1, pushing Card 2 down without moving it to column 0.
// - Switching numColumns (2 -> 3) reflows live without remounting, and Prepend/Append update counts cleanly.
for (const id of ['masonry-list', 'masonry-list-react'] as const) {
  test(
    `${id} packs variable-height cards into shortest column, expands in-column, and reflows numColumns`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const scale = await cssScale(platform, device);
      const box = async (testId: string) => {
        const b = await screen.getByTestId(testId).boundingBox();
        return { x: b.x / scale, y: b.y / scale, w: b.width / scale, h: b.height / scale };
      };

      // Force deterministic 2-column mode across phone, tablet, and desktop viewports.
      await screen.getByRole('button', '2 cols').tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('2 cols · 40 cards');

      // Card 0 (col 0, tall) and Card 1 (col 1, short) sit side by side; Card 2 packs below Card 1 in col 1.
      await expect.poll(async () => {
        const c0 = await box('masonry-card-0');
        const c1 = await box('masonry-card-1');
        const c2 = await box('masonry-card-2');
        return (
          Math.abs(c0.y - c1.y) <= 2 &&
          Math.abs(c1.x - c0.x - c0.w - 10) <= 2 &&
          Math.abs(c2.x - c1.x) <= 2 &&
          Math.abs(c2.y - c1.y - c1.h - 10) <= 2 &&
          c2.y < c0.y + c0.h
        );
      }).toBe(true);

      const c1Before = await box('masonry-card-1');
      const c2Before = await box('masonry-card-2');

      // Expanding Card 1 grows it and pushes Card 2 down inside column 1 without jumping columns.
      await screen.getByRole('button', '#2 Amber Glass Vase').tap();
      await expect(screen.getByTestId('masonry-extra-card-1')).toBeVisible();
      await expect.poll(async () => {
        const c1After = await box('masonry-card-1');
        const c2After = await box('masonry-card-2');
        return (
          c1After.h > c1Before.h + 10 &&
          Math.abs(c2After.x - c2Before.x) <= 2 &&
          c2After.y > c2Before.y + 10
        );
      }).toBe(true);

      // Switching to 3 columns places Card 0, Card 1, and Card 2 in three distinct columns on row 0.
      await screen.getByRole('button', '3 cols').tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('3 cols · 40 cards');
      await expect.poll(async () => {
        const c0 = await box('masonry-card-0');
        const c1 = await box('masonry-card-1');
        const c2 = await box('masonry-card-2');
        return (
          Math.abs(c0.y - c1.y) <= 2 &&
          Math.abs(c1.y - c2.y) <= 2 &&
          Math.abs(c1.x - c0.x - c0.w - 10) <= 2 &&
          Math.abs(c2.x - c1.x - c1.w - 10) <= 2
        );
      }).toBe(true);

      const prependedGap = async () => {
        const first = await box('masonry-pre-0');
        const second = await box('masonry-pre-1');
        return Math.abs(second.x - first.x - first.w - 10) <= 2;
      };

      // Prepend 2 and Append 4 update the dataset cleanly.
      await screen.getByRole('button', 'Prepend 2').tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('3 cols · 42 cards');
      await expect(screen.getByTestId('masonry-pre-0')).toBeVisible();
      await expect.poll(prependedGap).toBe(true);
      await screen.getByRole('button', 'Append 4').tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('3 cols · 46 cards');
      await expect.poll(prependedGap).toBe(true);
    },
  );
}

for (const id of ['masonry-list', 'masonry-list-react'] as const) {
  test(
    `${id} spans headers, sections and footers and restores card widths`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const scale = await cssScale(platform, device);
      await screen.getByRole('button', '2 cols').tap();
      const toggle = screen.getByRole('button', 'Highlights');
      await toggle.tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('2 cols · 6 cards');
      await expect
        .poll(async () => {
          const rows = await Promise.all(
            [0, 1, 2, 3, 4, 5].map((i) => screen.getByTestId('masonry-highlight-' + i).boundingBox()),
          );
          const [header, left, right] = rows;
          const near = (delta: number, px: number) => Math.abs(delta / scale - px) <= 2;
          return (
            header.width > 0 &&
            rows.every(
              (row, i) =>
                near(row.y - header.y, [0, 98, 98, 256, 334, 402][i]) &&
                near(row.x - header.x, i === 2 ? left.width / scale + 8 : 0) &&
                near(row.width - ([0, 3, 5].includes(i) ? header.width : left.width), 0),
            ) &&
            near(header.width - left.width - right.width, 8)
          );
        })
        .toBe(true);
      await toggle.tap();
      await expect(screen.getByTestId('masonry-meta')).toHaveText('2 cols · 40 cards');
      await expect
        .poll(async () => {
          const a = await screen.getByTestId('masonry-card-0').boundingBox();
          const b = await screen.getByTestId('masonry-card-1').boundingBox();
          return Math.abs((b.x - a.x - a.width) / scale - 10) <= 2 && Math.abs(a.y - b.y) <= 2 * scale;
        })
        .toBe(true);
    },
  );
}
