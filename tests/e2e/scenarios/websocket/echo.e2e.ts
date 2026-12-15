import { once } from 'node:events';
import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { echoServer } from '../../support/websocket/server.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

test(
  'WebSocket negotiates echo, round-trips text and bytes, and distinguishes clean and dropped connections',
  { tags: scenarioTags('websocket') },
  async ({ app, device, platform, screen }: Fixtures) => {
    // A browser and a desktop window run on this machine and reach the server on loopback. A device
    // reaches it over the network.
    const host = !isMobile(platform)
      ? '127.0.0.1'
      : process.env.E2E_WEBSOCKET_HOST ||
        Object.values(networkInterfaces())
          .flat()
          .find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;
    if (!host) throw new Error('Set E2E_WEBSOCKET_HOST to an address reachable from the device');
    const server = echoServer(host, 0);
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP echo server');
      await openScenario({ app, device, platform }, 'websocket');
      await screen.getByRole('textbox', 'Echo server').fill('ws://' + host + ':' + address.port);
      for (const [button, protocol] of [
        ['Connect', 'echo'],
        ['No protocol', 'no protocol'],
      ] as const) {
        await screen.getByRole('button', button).tap();
        await expect(screen.getByText('Connected · ' + protocol)).toBeVisible();
        await screen.getByRole('button', 'Send both').tap();
        await expect(screen.getByText('안녕, BakeNative!')).toBeVisible();
        await expect(screen.getByText('0 · 128 · 255')).toBeVisible();
        await screen.getByRole('button', 'Disconnect').tap();
        await expect(screen.getByText('Closed · 1000')).toBeVisible();

        if (protocol === 'echo') {
          server.once('headers', (headers) => headers.push('Sec-WebSocket-Protocol: echo'));
        } else {
          server.once('connection', (socket) => socket.terminate());
        }
        await screen.getByRole('button', button).tap();
        await expect(screen.getByText('Closed · 1006')).toBeVisible();
      }
    } finally {
      for (const socket of server.clients) socket.terminate();
      server.close();
    }
  },
);
