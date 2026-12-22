import { once } from 'node:events';
import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { echoServer, recordCloseFrames } from '../../support/websocket/server.ts';

test(
  'WebSocket.close() sends an empty Close frame for no args and exact payloads for 1000 and 3000 + reason',
  { tags: scenarioTags('websocket') },
  async ({ app, device, platform, screen }: Fixtures) => {
    const host = !isMobile(platform)
      ? '127.0.0.1'
      : process.env.E2E_WEBSOCKET_HOST ||
        Object.values(networkInterfaces())
          .flat()
          .find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;
    if (!host) throw new Error('Set E2E_WEBSOCKET_HOST to an address reachable from the device');

    const server = echoServer(host, 0);
    const closedFrames = recordCloseFrames(server);
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP echo server');

      await openScenario({ app, device, platform }, 'websocket');
      await screen.getByRole('textbox', 'Echo server').fill('ws://' + host + ':' + address.port);

      const cases = [
        {
          button: 'Close empty',
          expectedStatus: 'Closed · 1005',
          expectedDetail: 'clean · 1005 · "" · err 0',
          expectedPayloadHex: '',
          expectedServerCode: 1005,
          expectedServerReason: '',
        },
        {
          button: 'Close 1000',
          expectedStatus: 'Closed · 1000',
          expectedDetail: 'clean · 1000 · "" · err 0',
          expectedPayloadHex: '03e8',
          expectedServerCode: 1000,
          expectedServerReason: '',
        },
        {
          button: 'Close 3000',
          expectedStatus: 'Closed · 3000',
          expectedDetail: 'clean · 3000 · "x" · err 0',
          expectedPayloadHex: '0bb878',
          expectedServerCode: 3000,
          expectedServerReason: 'x',
        },
      ] as const;

      for (let i = 0; i < cases.length; i++) {
        const entry = cases[i];
        await screen.getByRole('button', 'No protocol').tap();
        await expect(screen.getByText('Connected · no protocol')).toBeVisible();
        await screen.getByRole('button', entry.button).tap();
        await expect(screen.getByText(entry.expectedStatus)).toBeVisible();
        await expect(screen.getByText(entry.expectedDetail)).toBeVisible();

        await expect.poll(() => closedFrames.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(i + 1);
        const frame = closedFrames[i];
        expect(frame.payload).not.toBeNull();
        expect(frame.payload?.toString('hex')).toBe(entry.expectedPayloadHex);
        expect(frame.code).toBe(entry.expectedServerCode);
        expect(frame.reason).toBe(entry.expectedServerReason);
      }
    } finally {
      for (const socket of server.clients) socket.terminate();
      server.close();
    }
  },
);
