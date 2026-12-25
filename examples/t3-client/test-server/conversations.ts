// The projects and threads of the test server: T3 Code's fake host answers the connection, this
// file answers what is asked about threads. Everything is in memory and written by us.
import { randomUUID } from 'node:crypto';
import { ProjectId, ThreadId } from '@t3tools/contracts/baseSchemas';
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ShellHttpSnapshot,
  type OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadShell,
} from '@t3tools/contracts/orchestrationV2';
import * as DateTime from 'effect/DateTime';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import {
  v2Project,
  v2ThreadShell,
} from '../vendor/t3code/packages/client-runtime/src/state/orchestrationV2TestFixtures.ts';
import { type Timeline, serveTimelines } from './timelines.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

const encodeSnapshot = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot));
const encodeItem = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ShellStreamItem));
type Item = OrchestrationV2ShellStreamItem;
export type ThreadFields = Partial<OrchestrationV2ThreadShell>;

export interface Conversations {
  readonly threads: ReadonlyMap<string, OrchestrationV2ThreadShell>;
  /** Adds a thread or changes one, and tells every connected client. */
  setThread(id: string, fields: ThreadFields): void;
  removeThread(id: string): void;
  /** The messages of a thread. */
  timeline(id: string): Timeline;
}

export const minutesAgo = (minutes: number) => DateTime.makeUnsafe(Date.now() - minutes * 60_000);

export function serveConversations(host: FakeHost): Conversations {
  const projects = [
    { ...v2Project, id: ProjectId.make('atlas'), title: 'atlas-api', workspaceRoot: '/work/atlas-api' },
    { ...v2Project, id: ProjectId.make('garden'), title: 'garden-web', workspaceRoot: '/work/garden-web' },
  ];
  const threads = new Map<string, OrchestrationV2ThreadShell>();
  const listeners = new Set<(item: Item) => void>();
  let sequence = 1;
  /** The sequences start again with the server, so each start names its events anew. */
  const eventLogId = randomUUID();

  const timelines = serveTimelines(host, threads, () => (sequence += 1), eventLogId);

  const snapshot = (): OrchestrationV2ShellSnapshot => ({
    schemaVersion: 1,
    snapshotSequence: sequence,
    eventLogId,
    projects,
    threads: [...threads.values()],
    archivedThreads: [],
  });
  const publish = (item: Item) => {
    for (const listener of listeners) listener(item);
  };

  host.setHttpHandler('/api/orchestration/shell', () => Effect.sync(() => Response.json(encodeSnapshot(snapshot()))));
  host.setRpcHandler(ORCHESTRATION_V2_WS_METHODS.subscribeShell, ({ socket, request, interrupted }) => {
    const send = (item: Item) => socket.sendChunk(request.id, [encodeItem(item)]);
    // A client that comes back sends the last sequence it saw. This server keeps no history, so
    // it always answers with the whole list.
    send({ kind: 'snapshot', snapshot: snapshot() });
    send({ kind: 'synchronized', throughSequence: sequence, eventLogId });
    listeners.add(send);
    return Deferred.await(interrupted).pipe(Effect.ensuring(Effect.sync(() => listeners.delete(send))));
  });

  return {
    threads,
    timeline: timelines.of,
    setThread(id, fields) {
      const threadId = ThreadId.make(id);
      const now = minutesAgo(0);
      const known: OrchestrationV2ThreadShell = threads.get(id) ?? {
        ...v2ThreadShell,
        id: threadId,
        projectId: projects[0]!.id,
        lineage: { ...v2ThreadShell.lineage, rootThreadId: threadId },
        createdAt: now,
        latestUserMessageAt: now,
      };
      const thread = { ...known, updatedAt: now, ...fields };
      threads.set(id, thread);
      sequence += 1;
      publish({ kind: 'thread.updated', sequence, location: 'active', thread });
    },
    removeThread(id) {
      if (!threads.delete(id)) return;
      sequence += 1;
      publish({ kind: 'thread.removed', sequence, location: 'active', threadId: ThreadId.make(id) });
    },
  };
}
