import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { startPrefetchServer } from '../../../../examples/frame-prefetch/server.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

function mobileHost(platform: string) {
  if (process.env.E2E_HTTP_HOST) return process.env.E2E_HTTP_HOST;
  if (platform === 'android') return '10.0.2.2';
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((ip) => ip?.family === 'IPv4' && !ip.internal);
  return lan?.address || '127.0.0.1';
}

test(
  'frame-prefetch fires GET HTTP request on Frame 0 while Hermes hydration is held off',
  {
    ...only(['ios', 'android'], 'holdHydration holds Hermes off on mobile hosts'),
    tags: scenarioTags('frame-prefetch'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const server = await startPrefetchServer(mobileHost(platform));
    try {
      await openScenario({ app, device, platform }, 'frame-prefetch', {
        screen: '/feed',
        screenParams: { api: server.url },
        holdHydration: true,
        allowHttpPrefetch: true,
      });

      // Hermes has NOT started (0 JS executed): the native host fires GET /api/feed from manifest.json
      // while the baked Frame-0 skeleton remains on screen even AFTER the 200 OK response arrives.
      await server.waitForHits(1, 8000);
      await new Promise((r) => setTimeout(r, 400));
      await expect(screen.getByText('Waiting for feed')).toBeVisible();
      await expect(screen.getByText('Frame-0 Feed Ready')).not.toBeVisible();
      expect(server.hits()).toBe(1);
    } finally {
      server.close();
    }
  },
);

test(
  'frame-prefetch fires POST HTTP request with JSON body on Frame 0 while Hermes hydration is held off',
  {
    ...only(['ios', 'android'], 'holdHydration holds Hermes off on mobile hosts'),
    tags: scenarioTags('frame-prefetch'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const server = await startPrefetchServer(mobileHost(platform));
    try {
      await openScenario({ app, device, platform }, 'frame-prefetch', {
        screen: '/query',
        screenParams: { api: server.url, topic: 'pre-hermes' },
        holdHydration: true,
        allowHttpPrefetch: true,
      });

      await server.waitForPostHits(1, 8000);
      await new Promise((r) => setTimeout(r, 400));
      await expect(screen.getByText('Waiting for query')).toBeVisible();
      await expect(screen.getByText('POST Query Ready')).not.toBeVisible();
      expect(server.postHits()).toBe(1);
      expect(JSON.parse(server.lastPostBody())).toEqual({ topic: 'pre-hermes' });
    } finally {
      server.close();
    }
  },
);
