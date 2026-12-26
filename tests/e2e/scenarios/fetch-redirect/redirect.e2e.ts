import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { redirectServers } from '../../support/redirect/server.ts';

// A browser and a desktop window run on this machine and reach the servers on loopback. A device
// reaches them over the network.
function serverHost(platform: string) {
  if (!isMobile(platform)) return '127.0.0.1';
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((ip) => ip?.family === 'IPv4' && !ip.internal);
  return process.env.E2E_HTTP_HOST || lan?.address || '127.0.0.1';
}

test(
  "fetch with redirect: 'error' rejects every redirect and the second address sees no request",
  { tags: scenarioTags('fetch-redirect') },
  async ({ app, device, platform, screen }: Fixtures) => {
    const servers = await redirectServers(serverHost(platform));
    try {
      await openScenario({ app, device, platform }, 'fetch-redirect');
      await expect(screen.getByText('Ready')).toBeVisible();
      await screen.getByRole('textbox', 'Server URL').fill(servers.url);

      await screen.getByRole('button', 'Stop at redirects').tap();
      await expect(screen.getByText('Stopped 10 of 10')).toBeVisible();
      // Each request reached the first address, so none was refused before it was sent.
      expect(servers.first).toEqual(
        [301, 302, 303, 307, 308].flatMap((status) => [`GET /${status}`, `POST /${status}`]),
      );
      expect(servers.second).toEqual([]);

      // The same second address does answer a request that follows.
      await screen.getByRole('button', 'Follow a redirect').tap();
      await expect(screen.getByText('Followed to: second address')).toBeVisible();
      expect(servers.second).toEqual(['GET /landing']);
    } finally {
      servers.close();
    }
  },
);
