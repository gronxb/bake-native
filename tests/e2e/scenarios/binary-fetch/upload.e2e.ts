import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { startServer } from '../../../../examples/binary-fetch/server.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

// A browser and a desktop window run on this machine and reach the server on loopback. A device
// reaches it over the network.
function serverHost(platform: string) {
  if (!isMobile(platform)) return '127.0.0.1';
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((ip) => ip?.family === 'IPv4' && !ip.internal);
  return process.env.E2E_HTTP_HOST || lan?.address || '127.0.0.1';
}

for (const id of ['binary-fetch', 'binary-fetch-octane'] as const) {
  test(
    id + ' uploads multiple files and echoes raw bytes',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      const server = await startServer(serverHost(platform));
      try {
        await openScenario({ app, device, platform }, id);
        await expect(screen.getByText('Ready')).toBeVisible();
        await screen.getByRole('textbox', 'Server URL').fill(server.url);
        await screen.getByRole('button', 'Upload and compare').tap();
        await expect(screen.getByText('2 files uploaded · 3 exact echoes')).toBeVisible();
        expect(server.received).toEqual(['upload', 'echo', 'echo', 'echo']);
      } finally {
        server.close();
      }
    },
  );
}
