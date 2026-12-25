// What a client asks the test server to do. No model answers: the reply is a sample text.
import type { RunId } from '@t3tools/contracts/baseSchemas';
import { ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2Command } from '@t3tools/contracts/orchestrationV2';
import * as Effect from 'effect/Effect';
import type { Conversations } from './conversations.ts';
import { writeAnswer } from './sample-messages.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

export interface Commands {
  /** Every command that arrived, repeated ones too. */
  readonly received: readonly OrchestrationV2Command[];
  /** Turns the next command down, as a real server does when a provider is gone. */
  refuseNext(): void;
  /** Takes the next command and drops the connection before the reply. */
  loseNextReply(): void;
  /** Milliseconds between two pieces of an answer. */
  pace: number;
  close(): void;
}

export function serveCommands(host: FakeHost, conversations: Conversations): Commands {
  const received: OrchestrationV2Command[] = [];
  /** The commands that were taken. A client that lost the reply sends the command again. */
  const taken = new Set<string>();
  const writing = new Map<string, AbortController>();
  let refuse = false;
  let loseReply = false;

  const answer = async (threadId: string, message: { id: string; text: string }) => {
    const stop = new AbortController();
    writing.set(threadId, stop);
    const timeline = conversations.timeline(threadId);
    const done = writeAnswer(timeline, { message, everyMs: commands.pace, signal: stop.signal });
    conversations.setThread(threadId, { status: 'running', activeRunId: timeline.runId as RunId });
    await done;
    writing.delete(threadId);
    if (conversations.threads.has(threadId))
      conversations.setThread(threadId, {
        status: stop.signal.aborted ? 'interrupted' : 'completed',
        activeRunId: null,
      });
  };

  /** Does the command, or gives the reason why not. */
  const run = (command: OrchestrationV2Command): string | null => {
    if (refuse) {
      refuse = false;
      return 'The test server turned this down.';
    }
    switch (command.type) {
      case 'message.dispatch': {
        if (command.modelSelection)
          conversations.setThread(command.threadId, {
            modelSelection: command.modelSelection,
            providerInstanceId: command.modelSelection.instanceId,
          });
        const message = { id: command.messageId, text: command.text };
        if (writing.has(command.threadId)) conversations.timeline(command.threadId).say(message, 'steer');
        else void answer(command.threadId, message);
        return null;
      }
      case 'run.interrupt':
        writing.get(command.threadId)?.abort();
        return null;
      case 'thread.model-selection.set':
        conversations.setThread(command.threadId, { modelSelection: command.modelSelection });
        return null;
      default:
        return `The test server does not know ${command.type}.`;
    }
  };

  host.setRpcHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, ({ socket, request }) =>
    Effect.sync(() => {
      const command = request.payload as OrchestrationV2Command;
      received.push(command);
      const problem = taken.has(command.commandId) ? null : run(command);
      if (problem === null) {
        taken.add(command.commandId);
        if (loseReply) {
          loseReply = false;
          return host.dropSockets();
        }
        socket.sendExitSuccess(request.id, { sequence: received.length });
      } else
        socket.sendExitFail(request.id, {
          _tag: 'OrchestrationV2DispatchCommandError',
          commandId: command.commandId,
          commandType: command.type,
          message: problem,
        });
    }),
  );

  const commands: Commands = {
    received,
    pace: 40,
    refuseNext: () => (refuse = true),
    loseNextReply: () => (loseReply = true),
    close() {
      for (const stop of writing.values()) stop.abort();
    },
  };
  return commands;
}
