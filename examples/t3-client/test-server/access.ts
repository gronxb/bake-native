// Who has access to the test server: the client that asks and one more. Neither can be signed out.
import { AuthAccessStreamEvent, AuthStandardClientScopes } from '@t3tools/contracts/auth';
import { AuthSessionId } from '@t3tools/contracts/baseSchemas';
import { WS_METHODS } from '@t3tools/contracts/rpc';
import * as Deferred from 'effect/Deferred';
import * as Schema from 'effect/Schema';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';
import { minutesAgo } from './conversations.ts';

const encodeEvent = Schema.encodeSync(Schema.toCodecJson(AuthAccessStreamEvent));

export function serveAccess(host: FakeHost) {
  const session = (id: string, label: string, current: boolean) => ({
    sessionId: AuthSessionId.make(id),
    subject: 'test',
    scopes: AuthStandardClientScopes,
    method: 'bearer-access-token' as const,
    client: { label, deviceType: current ? ('unknown' as const) : ('desktop' as const) },
    issuedAt: minutesAgo(current ? 1 : 3 * 24 * 60),
    expiresAt: minutesAgo(-30 * 24 * 60),
    lastConnectedAt: minutesAgo(current ? 0 : 90),
    connected: current,
    current,
  });
  host.setRpcHandler(WS_METHODS.subscribeAuthAccess, ({ socket, request, interrupted }) => {
    const clientSessions = [
      session('session-this', 'This client', true),
      session('session-desk', 'Desk computer', false),
    ];
    socket.sendChunk(request.id, [
      encodeEvent({ version: 1, revision: 1, type: 'snapshot', payload: { pairingLinks: [], clientSessions } }),
    ]);
    return Deferred.await(interrupted);
  });
}
