// What a client asks the test server to do. No model answers: the reply is a sample text.
import type { RunId } from '@t3tools/contracts/baseSchemas';
import { ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2Command } from '@t3tools/contracts/orchestrationV2';
import * as Effect from 'effect/Effect';
import * as DateTime from 'effect/DateTime';
import type { Conversations } from './conversations.ts';
import { writeAnswer } from './sample-messages.ts';
import type { AskKind } from './sample-requests.ts';
import { threadChange } from './thread-changes.ts';
import type { Timeline } from './timelines.ts';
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
  /** Lets the agent of a thread ask the person; its work waits until every request is settled. */
  ask(threadId: string, kind: AskKind): string;
  /** Lets the agent of a thread write an answer by itself, as `Stop` ends it. */
  write(threadId: string, everyMs?: number): void;
  close(): void;
}

export function serveCommands(host: FakeHost, conversations: Conversations): Commands {
  const received: OrchestrationV2Command[] = [];
  /** The commands that were taken. A client that lost the reply sends the command again. */
  const taken = new Set<string>();
  const writing = new Map<string, AbortController>();
  /** The threads whose run only waits for the person. */
  const asking = new Set<string>();
  let refuse = false;
  let loseReply = false;

  const answer = async (threadId: string, message?: { id: string; text: string }, everyMs = commands.pace) => {
    const stop = new AbortController();
    writing.set(threadId, stop);
    const timeline = conversations.timeline(threadId);
    const done = writeAnswer(timeline, { ...(message ? { message } : {}), everyMs, signal: stop.signal });
    conversations.setThread(threadId, { status: 'running', activeRunId: timeline.runId as RunId });
    await done;
    writing.delete(threadId);
    if (conversations.threads.has(threadId))
      conversations.setThread(threadId, {
        status: stop.signal.aborted ? 'interrupted' : 'completed',
        activeRunId: null,
      });
  };

  /** Shows the oldest waiting request in the thread list. */
  const showWaiting = (threadId: string) => {
    const request = conversations.timeline(threadId).waiting[0];
    conversations.setThread(threadId, {
      pendingRuntimeRequest: request ? { id: request.id, kind: request.kind, createdAt: request.createdAt } : null,
    });
  };
  const endAsking = (threadId: string, status: 'completed' | 'interrupted') => {
    if (!asking.delete(threadId)) return;
    conversations.timeline(threadId).endRun(DateTime.nowUnsafe(), status);
    conversations.setThread(threadId, { status, activeRunId: null });
  };
  const settle = (threadId: string, id: string, fields: Parameters<Timeline['settle']>[1]) => {
    const timeline = conversations.timeline(threadId);
    if (!timeline.settle(id, fields)) return 'This request is already settled.';
    showWaiting(threadId);
    if (timeline.waiting.length === 0) endAsking(threadId, 'completed');
    return null;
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
        for (const { id } of conversations.timeline(command.threadId).waiting)
          conversations.timeline(command.threadId).settle(id, { status: 'cancelled' });
        showWaiting(command.threadId);
        endAsking(command.threadId, 'interrupted');
        return null;
      case 'runtime-request.respond':
        return settle(command.threadId, command.requestId, {
          status: 'resolved',
          ...(command.decision ? { decision: command.decision } : {}),
          ...(command.answers ? { answers: command.answers } : {}),
        });
      case 'thread.user-input.dismiss':
        return settle(command.threadId, command.requestId, { status: 'cancelled' });
      case 'queued-run.cancel':
        return conversations.timeline(command.threadId).dequeue(command.runId) ? null : 'This message is not queued.';
      case 'thread.model-selection.set':
        conversations.setThread(command.threadId, { modelSelection: command.modelSelection });
        return null;
      default: {
        const change = threadChange(command, DateTime.nowUnsafe());
        if (change === null) return `The test server does not know ${command.type}.`;
        conversations.setThread((command as { threadId: string }).threadId, change);
        return null;
      }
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
    ask(threadId, kind) {
      const timeline = conversations.timeline(threadId);
      if (!writing.has(threadId) && !asking.has(threadId)) {
        asking.add(threadId);
        timeline.startRun(DateTime.nowUnsafe());
        timeline.say({ text: 'Keep the product list for five minutes.' }, 'turn_start');
        conversations.setThread(threadId, { status: 'running', activeRunId: timeline.runId as RunId });
      }
      const id = timeline.ask(kind);
      showWaiting(threadId);
      return id;
    },
    write(threadId, everyMs) {
      if (!writing.has(threadId)) void answer(threadId, undefined, everyMs);
    },
    close() {
      for (const stop of writing.values()) stop.abort();
    },
  };
  return commands;
}
