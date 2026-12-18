import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/popover-backdrop: elements appearing via CSS transition on a screen with
// `backdrop-filter: blur(...)` — both behind a blurred glass pane and on a blurred card itself —
// must update and paint visibly instead of staying invisible in a stale Frame-0 blur snapshot.

function countStageColors(png: PNG, yStart: number): { crimson: number; emerald: number } {
  let crimson = 0;
  let emerald = 0;
  const { width, height, data } = png;
  const startY = Math.min(height, Math.max(0, Math.floor(yStart)));
  for (let y = startY; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // #dc2626 behind rgba(255,255,255,0.15) blur composites around rgb(225, 65, 65).
      if (r > 170 && g < 115 && b < 115) crimson++;
      // #16a34a pill inside the fading backdrop-filter card => rgb(22, 163, 74).
      if (r < 80 && g > 130 && b < 110) emerald++;
    }
  }
  return { crimson, emerald };
}

test(
  'transition-appearing elements behind and on backdrop-filter views become visibly painted',
  { tags: [...scenarioTags('popover-backdrop'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'popover-backdrop');
    const toggle = screen.getByRole('button', 'Toggle glass reveal');
    await expect(toggle).toBeVisible();

    // Scan below the toggle button so OS window chrome (e.g. macOS traffic lights) is excluded.
    const toggleBox = (await toggle.boundingBox())!;
    const yStart = toggleBox.y + toggleBox.height;

    const beforePng = PNG.sync.read(readFileSync(await app.screenshot('backdrop-transition-before')));
    const before = countStageColors(beforePng, yStart);
    expect(before.crimson, 'crimson element behind glass starts at opacity 0').toBeLessThan(10);
    expect(before.emerald, 'emerald pill inside fading glass card starts at opacity 0').toBeLessThan(10);

    await toggle.tap();

    // Poll until the 150ms CSS transition settles on slow CI / emulators (up to 1500ms).
    const deadline = Date.now() + 1500;
    let after = { crimson: 0, emerald: 0 };
    let attempt = 0;
    while (true) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 220 : 120));
      attempt++;
      const afterPng = PNG.sync.read(readFileSync(await app.screenshot(`backdrop-transition-after-${attempt}`)));
      after = countStageColors(afterPng, yStart);
      if ((after.crimson >= 200 && after.emerald >= 200) || Date.now() >= deadline) break;
    }
    expect(
      after.crimson,
      `crimson element behind backdrop-filter must appear after opacity transition (got ${after.crimson} px)`,
    ).toBeGreaterThanOrEqual(200);
    expect(
      after.emerald,
      `emerald pill inside transitioning backdrop-filter card must appear (got ${after.emerald} px)`,
    ).toBeGreaterThanOrEqual(200);
  },
);
