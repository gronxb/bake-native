import { test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { exercisePack } from '../../support/holo-cards/pack-gestures.ts';
import { only } from '../../support/platform.ts';

test(
  'tear the seam, pull the card free, then tilt it without moving the page',
  {
    tags: scenarioTags('holo-cards'),
    ...only(['ios', 'android'], 'tears the pack seam and pulls the card free with finger swipes on a touch screen'),
    timeout: 180000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');
    await exercisePack(screen);
  },
);
