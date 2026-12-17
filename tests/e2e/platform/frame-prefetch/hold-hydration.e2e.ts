import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { startPrefetchServer } from '../../../../examples/frame-prefetch/server.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

function lanHost() {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((ip) => ip?.family === 'IPv4' && !ip.internal);
  return process.env.E2E_HTTP_HOST || lan?.address || '127.0.0.1';
}

test(
  'frame-prefetch fires HTTP request on Frame 0 while Hermes hydration is held off',
  {
    ...only(['ios', 'android'], 'holdHydration holds Hermes off on mobile hosts'),
    tags: scenarioTags('frame-prefetch'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const server = await startPrefetchServer(lanHost());
    try {
      await openScenario({ app, device, platform }, 'frame-prefetch', {
        screen: '/feed',
        screenParams: { api: server.url },
        holdHydration: true,
        allowHttpPrefetch: true,
      });

      // Hermes has NOT started (0 JS executed): the baked Frame-0 skeleton remains on screen,
      // yet the native host already fired GET /api/feed from manifest.json.
      await expect(screen.getByText('Waiting for feed')).toBeVisible();
      await server.waitForHits(1, 8000);
      expect(server.hits()).toBe(1);
    } finally {
      server.close();
    }
  },
);
