import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { startPrefetchServer } from '../../../../examples/frame-prefetch/server.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

function serverHost(platform: string) {
  if (!isMobile(platform)) return '127.0.0.1';
  if (process.env.E2E_HTTP_HOST) return process.env.E2E_HTTP_HOST;
  if (platform === 'android') return '10.0.2.2';
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((ip) => ip?.family === 'IPv4' && !ip.internal);
  return lan?.address || '127.0.0.1';
}

test(
  'frame-prefetch claims Frame-0 GET fetch once on hydration and hits network on refetch',
  { tags: [...scenarioTags('frame-prefetch'), 'a11y'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    const server = await startPrefetchServer(serverHost(platform));
    try {
      await openScenario({ app, device, platform }, 'frame-prefetch', {
        screen: '/feed',
        screenParams: { api: server.url },
        allowHttpPrefetch: true,
      });

      await expect(screen.getByText('Frame-0 Feed Ready')).toBeVisible();
      await expect(screen.getByText('Response #1 · Claimed: 1')).toBeVisible();
      expect(server.hits()).toBe(1);

      const refetchBtn = screen.getByRole('button', 'Refetch');
      await expect(refetchBtn).toBeVisible();
      await refetchBtn.tap();
      await expect(screen.getByText('Response #2 · Claimed: 1')).toBeVisible();
      expect(server.hits()).toBe(2);
    } finally {
      server.close();
    }
  },
);

test(
  'frame-prefetch claims Frame-0 POST fetch with JSON body once on hydration and hits network on refetch',
  { tags: scenarioTags('frame-prefetch') },
  async ({ app, device, platform, screen }: Fixtures) => {
    const server = await startPrefetchServer(serverHost(platform));
    try {
      await openScenario({ app, device, platform }, 'frame-prefetch', {
        screen: '/query',
        screenParams: { api: server.url, topic: 'graphql "v2"' },
        allowHttpPrefetch: true,
      });

      await expect(screen.getByText('POST Query Ready')).toBeVisible();
      await expect(screen.getByText('Topic: graphql "v2"')).toBeVisible();
      await expect(screen.getByText('Response #1 · Claimed: 1')).toBeVisible();
      expect(server.postHits()).toBe(1);
      expect(JSON.parse(server.lastPostBody())).toEqual({ topic: 'graphql "v2"' });

      await screen.getByRole('button', 'Refetch').tap();
      await expect(screen.getByText('Response #2 · Claimed: 1')).toBeVisible();
      expect(server.postHits()).toBe(2);
    } finally {
      server.close();
    }
  },
);
