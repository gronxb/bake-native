import { once } from 'node:events';
import { networkInterfaces } from 'node:os';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { echoServer, recordCloseFrames } from '../../support/websocket/server.ts';

test(
  'WebSocket.close() sends expected Close frames, reports clean 1005/1000/3000, and reports 1006 on unclean TCP drop',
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

      // Android keeps OkHttp 5.3.2 (proxies, cert pinning, network security config, IPv6 fallback);
      // OkHttp's WebSocketProtocol.validateCloseCode rejects 0 and 1005 and has no zero-arg close(),
      // so Android sends 1000 on the wire for no-arg close() while JS core maps the echoed fallback
      // back to 1005 so the app-visible CloseEvent is identical across all five platforms.
      const isAndroid = platform === 'android';
      const cases = [
        {
          button: 'Close empty',
          expectedStatus: 'Closed · 1005',
          expectedDetail: 'clean · 1005 · "" · err 0',
          expectedPayloadHex: isAndroid ? '03e8' : '',
          expectedServerCode: isAndroid ? 1000 : 1005,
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
          expectedDetail: 'clean · 3000 · "" · err 0',
          expectedPayloadHex: '0bb8',
          expectedServerCode: 3000,
          expectedServerReason: '',
        },
        // CFNetwork rejects a one-byte reason on iOS 18.1 and 27.2. Require an error
        // and no Close frame there, and the exact reason-bearing payload elsewhere.
        ...([1000, 3000] as const).map((code) => ({
          button: 'Reason ' + code,
          expectedStatus: platform === 'ios' ? 'Closed · 1006' : 'Closed · ' + code,
          expectedDetail: platform === 'ios' ? 'unclean · 1006 · "" · err 1' : 'clean · ' + code + ' · "x" · err 0',
          expectedPayloadHex: platform === 'ios' ? null : code === 3000 ? '0bb878' : '03e878',
          expectedServerCode: platform === 'ios' ? 1006 : code,
          expectedServerReason: platform === 'ios' ? '' : 'x',
        })),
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
        if (entry.expectedPayloadHex === null) {
          expect(frame.payload).toBeNull();
        } else {
          expect(frame.payload).not.toBeNull();
          expect(frame.payload?.toString('hex')).toBe(entry.expectedPayloadHex);
        }
        expect(frame.code).toBe(entry.expectedServerCode);
        expect(frame.reason).toBe(entry.expectedServerReason);
      }

      // Unclean drop: server terminates TCP without sending a Close frame -> wasClean: false, code 1006.
      // Chromium fires close(1006, '', false) without an error event on post-open TCP EOF; native hosts fire error + close(1006).
      server.once('connection', (socket) => socket.terminate());
      await screen.getByRole('button', 'No protocol').tap();
      await expect(screen.getByText('Closed · 1006')).toBeVisible();
      await expect(
        screen.getByText(platform === 'web' ? 'unclean · 1006 · "" · err 0' : 'unclean · 1006 · "" · err 1'),
      ).toBeVisible();

      // Protocol failure: unrequested subprotocol header fails the connection with error + close(1006, '', false) on all 5 platforms.
      server.once('headers', (headers) => headers.push('Sec-WebSocket-Protocol: echo'));
      await screen.getByRole('button', 'No protocol').tap();
      await expect(screen.getByText('Closed · 1006')).toBeVisible();
      await expect(screen.getByText('unclean · 1006 · "" · err 1')).toBeVisible();
    } finally {
      for (const socket of server.clients) socket.terminate();
      server.close();
    }
  },
);
