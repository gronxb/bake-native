import { expect } from 'e2e';
import type { Fixtures } from '../scenarios.ts';

/**
 * A List of 10 rows of 50 with a border of 2. Its box is 150 high with a padding below of 34, or 100 high without one,
 * and one press changes both. The numbers are Chromium's, from the outer corner of the list (docs/design/list-place,
 * padding.json, "the box and its padding below change with a border, at the end").
 */
export async function expectBoxAndPaddingTogether(screen: Fixtures['screen'], scale: number) {
  const press = (name: string) => screen.getByRole('button', name).tap();
  const edge = screen.getByTestId('key-edge');
  // The text above the list ends where the list starts.
  const place = async (row: string) => {
    const [above, box] = [await edge.boundingBox(), await screen.getByTestId('key-' + row).boundingBox()];
    return [box.x - above.x, box.y - above.y - above.height].map((px) => Math.round(px / scale));
  };
  await expect
    .poll(() => place('k0'), { message: 'the first row, inside the border and the padding' })
    .toEqual([42, 2]);
  await press('Last key');
  await expect.poll(() => place('k9'), { message: 'at the end, above the padding' }).toEqual([42, 64]);
  await press('Change box');
  await expect(edge).toHaveText('Low');
  await expect
    .poll(() => place('k9'), { message: 'a shorter box without the padding: the row stays' })
    .toEqual([42, 64]);
  await press('Last key');
  await expect.poll(() => place('k9'), { message: 'at the end of the shorter box' }).toEqual([42, 48]);
  await press('Change box');
  await expect(edge).toHaveText('High');
  await expect
    .poll(() => place('k9'), { message: 'a higher box with the padding: at the end again' })
    .toEqual([42, 64]);
}
