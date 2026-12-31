import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// The panel has a single grey field (#888) on white. Its long horizontal edges
// distinguish the focus stroke from the caret and letters at any display scale.
function edge(path: string) {
  const { data, width, height } = PNG.sync.read(readFileSync(path));
  const colors = new Set<string>();
  // Exclude window decorations above the panel.
  for (let y = Math.floor(height / 8); y < height * 0.5; y++) {
    let blue = 0, dark = 0, grey = 0;
    for (let x = Math.floor(width / 4); x < (3 * width) / 4; x++) {
      const i = 4 * (y * width + x);
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (b - r > 60 && b - g > 40) blue++;
      if (Math.max(r, g, b) < 90) dark++;
      if (Math.min(r, g, b) > 110 && Math.max(r, g, b) < 160) grey++;
    }
    if (blue > width * 0.4) colors.add('blue');
    if (dark > width * 0.4) colors.add('dark');
    if (grey > width * 0.4) colors.add('grey');
  }
  return [...colors].sort();
}

const id = 'field-focus-value';
test(
  'desktop text field keeps its grey border on click and shows a neutral stroke after Tab',
  {
    tags: [...scenarioTags(id), 'a11y'],
    ...only(['macos', 'windows'], 'checks the desktop host default text field focus painting'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, id);
    await screen.getByRole('button', 'Edit name').tap();
    const field = screen.getByRole('textbox', 'Name');
    await expect(field).toBeFocused();
    const { x, y, width, height } = await field.boundingBox();
    const click = async () => {
      await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
      await expect(field).toBeFocused();
      await expect.poll(async () => edge(await app.screenshot('clicked-field'))).toEqual(['grey']);
    };
    await click();
    await field.press('Tab');
    const done = screen.getByRole('button', 'Done');
    await expect(done).toBeFocused();
    await done.press('Shift+Tab');
    await expect(field).toBeFocused();
    await expect.poll(async () => edge(await app.screenshot('tabbed-field'))).toEqual(['dark']);
    await click();
  },
);
