import { expect, type Screen } from 'e2e';

/** Every row of tests/keyed-move is on the screen, from top to bottom in `order` ("CBA"). */
export async function expectRows(screen: Screen, order: string): Promise<void> {
  await expect(screen.getByTestId('state')).toHaveText(new RegExp('^Order ' + order + ' '));
  for (const row of order) await expect(screen.getByTestId('row-' + row)).toBeVisible();
  await expect
    .poll(async () => {
      const tops: [string, number][] = [];
      for (const row of order) tops.push([row, (await screen.getByTestId('row-' + row).boundingBox()).y]);
      return tops
        .sort((a, b) => a[1] - b[1])
        .map(([row]) => row)
        .join('');
    })
    .toBe(order);
}
