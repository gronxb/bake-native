import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

function hasCenterDrone(file: string) {
  const { width, height, data } = PNG.sync.read(readFileSync(file));
  // The orange engine covers the reticle. Scattered debris after a hit does not.
  const radius = Math.floor(height * 0.017);
  let orange = 0;
  for (let y = Math.floor(height / 2) - radius; y < height / 2 + radius; y++) {
    for (let x = Math.floor(width / 2) - radius; x < width / 2 + radius; x++) {
      const i = (y * width + x) * 4;
      if (data[i] > 200 && data[i + 1] < 135 && data[i + 2] < 110) orange++;
    }
  }
  return orange > radius * radius * 0.4;
}

test(
  'Orbit scores a drone, locks input on pause and recharges dash on resume',
  { tags: [...scenarioTags('webgpu'), 'a11y'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'webgpu');
    const pause = screen.getByRole('button', 'Pause');
    const fire = screen.getByRole('button', 'Fire');
    const dash = screen.getByRole('button', 'Dash');
    await expect(screen.getByText('FIRE TO ENGAGE')).toBeVisible({ timeout: 30000 });
    await expect(screen.getByTestId('arena')).toBeVisible();
    await fire.tap();
    await expect(screen.getByText('000100')).toBeVisible();
    await pause.tap();
    await expect(fire).toBeDisabled();
    await expect(dash).toBeDisabled();
    await screen.getByRole('button', 'Resume').tap();
    await dash.tap();
    await expect(dash).toBeDisabled();
    await expect(dash).toBeEnabled({ timeout: 8000 });
    await expect(screen.getByText('000100')).toBeVisible();
  },
);

test(
  'Orbit renders a drone at the reticle and clears it on the first hit',
  { tags: [...scenarioTags('webgpu'), 'parity'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'webgpu');
    await expect(screen.getByText('FIRE TO ENGAGE')).toBeVisible({ timeout: 30000 });
    const arena = screen.getByTestId('arena');
    expect(hasCenterDrone(await arena.screenshot('first-drone'))).toBe(true);
    await screen.getByRole('button', 'Fire').tap();
    await expect(screen.getByText('000100')).toBeVisible();
    expect(hasCenterDrone(await arena.screenshot('first-hit'))).toBe(false);
  },
);
