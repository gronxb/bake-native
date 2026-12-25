// The output of a command, which a client asks for when a person opens its row.
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2CommandOutputFrame,
  type OrchestrationV2SubscribeCommandOutputInput,
} from '@t3tools/contracts/orchestrationV2';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { Conversations } from './conversations.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

const encodeFrame = Schema.encodeSync(OrchestrationV2CommandOutputFrame);

/** Sends all of it at once and says that the command has ended, as a server does for finished work. */
export function serveCommandOutput(host: FakeHost, conversations: Conversations): void {
  host.setRpcHandler(ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput, ({ socket, request, interrupted }) => {
    const { threadId, itemId } = request.payload as OrchestrationV2SubscribeCommandOutputInput;
    const item = conversations.timeline(threadId).items.find(({ id }) => id === itemId);
    const text = item?.type === 'command_execution' ? (item.output ?? '') : '';
    socket.sendChunk(request.id, [encodeFrame({ kind: 'replace', text, truncated: false, running: false })]);
    return Deferred.await(interrupted);
  });
}
