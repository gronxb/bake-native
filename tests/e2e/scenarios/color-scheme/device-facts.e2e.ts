import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

// The same screen as one-answer: what the device says of motion and pointers. A phone is used with a finger and has
// no hover, a computer with a mouse. Every run prints the five values. Motion is on for a run: with it off, transitions
// and animations end at once, and a test of them proves nothing (support/device-motion.ts looks before the run).
for (const id of ['color-scheme-react', 'color-scheme'] as const) {
  test(
    `CSS and plain JavaScript know the pointer of the device (${id})`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const facts = await screen.getByText(/^device: motion=/).textContent();
      console.log(`${id} on ${platform}, ${facts}`);
      const main = isMobile(platform) ? 'hover=no pointer=coarse' : 'hover=yes pointer=fine';
      expect(facts).toContain(`device: motion=full ${main} `);
      await expect(screen.getByText(isMobile(platform) ? 'css: finger' : 'css: mouse')).toBeVisible();
      await expect(screen.getByText(isMobile(platform) ? 'css: mouse' : 'css: finger')).toBeHidden();
    },
  );
}
