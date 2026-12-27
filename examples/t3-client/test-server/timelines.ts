// The messages of the test server's threads: the newest page, older pages, and live changes,
// in the form T3 Code's own server sends them.
import {
  EventId,
  MessageId,
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from '@t3tools/contracts/baseSchemas';
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  OrchestrationV2GetTurnItemResult,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from '@t3tools/contracts/orchestrationV2';
import * as DateTime from 'effect/DateTime';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { v2Projection } from '../vendor/t3code/packages/client-runtime/src/state/orchestrationV2TestFixtures.ts';
import { ASKS, type AskKind } from './sample-requests.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

const encodeBounded = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot));
const encodePage = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage));
const encodeItem = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
const encodeOneItem = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const PAGE = 60;
/** How many kept steps one answer holds; small, so that a client has to ask more than once. */
const WORK_PAGE = 2;
const PATH = /^\/api\/orchestration\/threads\/([^/]+)\/(bounded|history)$/;

type StreamItem = OrchestrationV2ThreadStreamItem;
type Body<T> = T extends OrchestrationV2TurnItem
  ? Omit<T, keyof typeof BASE | 'id' | 'threadId' | 'ordinal' | 'messageId'>
  : never;
/** What differs between items; the rest is filled in. */
export type ItemBody = Body<OrchestrationV2TurnItem> & Partial<Pick<OrchestrationV2TurnItem, keyof typeof BASE>>;

const BASE = {
  runId: null as RunId | null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  status: 'completed' as OrchestrationV2TurnItem['status'],
  title: null as string | null,
  startedAt: null as DateTime.Utc | null,
  completedAt: null as DateTime.Utc | null,
  updatedAt: DateTime.makeUnsafe(0),
};

export interface Timeline {
  readonly items: readonly OrchestrationV2TurnItem[];
  /** Starts a run; the items added after it belong to it until the next one. */
  startRun(at: DateTime.Utc, userMessageId?: string): void;
  endRun(at: DateTime.Utc, status?: OrchestrationV2Run['status']): void;
  add(body: ItemBody, messageId?: string): string;
  /** What the person wrote: the start of a run, or more for the running one. */
  say(message: { readonly id?: string; readonly text: string }, intent: 'turn_start' | 'steer'): void;
  /** Puts a message behind the running turn and returns the id of its run. It waits until it is removed. */
  enqueue(text: string): string;
  /** Removes a message that waits; false when none has this id. */
  dequeue(runId: string): boolean;
  /** The run of the items added now. */
  readonly runId: string | null;
  change(id: string, fields: Partial<ItemBody>): void;
  /** Puts a request for the person into the thread and returns its id. */
  ask(kind: AskKind): RuntimeRequestId;
  /** Ends a waiting request; false when there is none with this id. */
  settle(id: string, fields: Pick<OrchestrationV2RuntimeRequest, 'status' | 'decision' | 'answers'>): boolean;
  /** The requests that still wait, oldest first. */
  readonly waiting: readonly OrchestrationV2RuntimeRequest[];
  /**
   * Keeps back what a real server keeps back: of finished work only the first step is sent, and no
   * output of a command. A client asks for the rest. For clients that open the thread after this is set.
   */
  keepBack: boolean;
  /** More text of an answer or a thought that is still being written. */
  write(id: string, chunk: string, done?: boolean): void;
  /** Sends what happens from now on, or after a sequence number; the result ends it. */
  follow(after: number | undefined, send: (item: StreamItem) => void): () => void;
}

export interface Timelines {
  of(threadId: string): Timeline;
}

export function serveTimelines(
  host: FakeHost,
  threads: ReadonlyMap<string, OrchestrationV2ThreadShell>,
  nextSequence: () => number,
  /** Names this server's events. */
  eventLogId: string,
): Timelines {
  const timelines = new Map<string, ReturnType<typeof createTimeline>>();
  const of = (id: string) => {
    let timeline = timelines.get(id);
    if (!timeline) timelines.set(id, (timeline = createTimeline(ThreadId.make(id), threads, nextSequence, eventLogId)));
    return timeline;
  };

  host.setHttpPatternHandler(
    'thread pages',
    (path) => PATH.test(path),
    ({ url }) =>
      Effect.sync(() => {
        const [, id = '', kind] = PATH.exec(url.pathname)!;
        if (!threads.has(decodeURIComponent(id))) return new Response(null, { status: 404 });
        const timeline = of(decodeURIComponent(id));
        if (kind === 'bounded') return Response.json(timeline.newest());
        const cursor = url.searchParams.get('cursor') ?? '';
        return Response.json(
          url.searchParams.get('view') === 'work'
            ? timeline.work(url.searchParams.get('throughEntryId') ?? '', cursor)
            : timeline.page(Number(cursor)),
        );
      }),
  );
  host.setRpcHandler(ORCHESTRATION_V2_WS_METHODS.subscribeThread, ({ socket, request, interrupted }) => {
    const input = request.payload as { threadId: string; afterSequence?: number; eventLogId?: string };
    const send = (item: StreamItem) => socket.sendChunk(request.id, [encodeItem(item)]);
    // As a real server: a place in the events of another start says nothing, so the client gets all.
    const known = input.eventLogId === undefined || input.eventLogId === eventLogId;
    const stop = of(input.threadId).follow(known ? input.afterSequence : undefined, send);
    return Deferred.await(interrupted).pipe(Effect.ensuring(Effect.sync(stop)));
  });
  host.setRpcHandler(ORCHESTRATION_V2_WS_METHODS.getTurnItem, ({ socket, request }) =>
    Effect.sync(() => {
      const input = request.payload as { threadId: string; itemId: string };
      const item = of(input.threadId).items.find(({ id }) => id === input.itemId) ?? null;
      socket.sendExitSuccess(request.id, encodeOneItem({ item }));
    }),
  );
  return { of };
}

function createTimeline(
  threadId: ThreadId,
  threads: ReadonlyMap<string, OrchestrationV2ThreadShell>,
  nextSequence: () => number,
  eventLogId: string,
) {
  const items: OrchestrationV2TurnItem[] = [];
  const messages = new Map<string, OrchestrationV2ConversationMessage>();
  const runs: OrchestrationV2Run[] = [];
  /** Runs that wait behind the running one. */
  const queue: OrchestrationV2Run[] = [];
  let queued = 0;
  const requests = new Map<string, OrchestrationV2RuntimeRequest>();
  const log: Extract<StreamItem, { sequence: number }>[] = [];
  const listeners = new Set<(item: StreamItem) => void>();
  let sequence = nextSequence();

  const publish = (item: (sequence: number) => (typeof log)[number]) => {
    sequence = nextSequence();
    log.push(item(sequence));
    for (const listener of listeners) listener(log.at(-1)!);
  };
  const event = (
    type: 'turn-item.updated' | 'message.updated' | 'run.created' | 'run.updated' | 'runtime-request.updated',
    payload: unknown,
  ) =>
    publish((next) => ({
      kind: 'event',
      sequence: next,
      event: {
        id: EventId.make(`${threadId}-event-${next}`),
        threadId,
        occurredAt: DateTime.nowUnsafe(),
        type,
        payload,
      } as OrchestrationV2DomainEvent,
    }));

  const row = (item: OrchestrationV2TurnItem, position: number): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: 'local',
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  });
  let keepBack = false;
  /** An item without the output a real server leaves out. */
  const light = (item: OrchestrationV2TurnItem): OrchestrationV2TurnItem => {
    if (!keepBack || item.type !== 'command_execution' || !item.output) return item;
    const { output: _left, ...rest } = item;
    return { ...rest, outputOmitted: true };
  };
  const allRows = (from: number, to: number) =>
    items.slice(from, to).map((item, index) => row(light(item), from + index));
  const isKeptWork = ({ item }: OrchestrationV2ProjectedTurnItem) =>
    !['user_message', 'assistant_message', 'user_input_request', 'approval_request'].includes(item.type) &&
    runs.find((run) => run.id === item.runId)?.completedAt != null;
  /** The rows as they are sent: of each block of finished work the first, which says what is missing. */
  const rows = (from: number, to: number) => {
    const all = allRows(from, to);
    if (!keepBack) return all;
    const sent: OrchestrationV2ProjectedTurnItem[] = [];
    for (let start = 0; start < all.length;) {
      let end = start + 1;
      const first = all[start]!;
      if (isKeptWork(first))
        while (end < all.length && isKeptWork(all[end]!) && all[end]!.item.runId === first.item.runId) end += 1;
      const lastOrdinal = all[end - 1]!.item.ordinal;
      const deferredWork = { cursor: `work-${lastOrdinal + 1}`, itemCount: end - start, lastOrdinal };
      sent.push(end - start > 1 ? { ...first, item: { ...first.item, deferredWork } } : first);
      start = end;
    }
    return sent;
  };
  const messagesOf = (page: readonly OrchestrationV2ProjectedTurnItem[]) =>
    page.flatMap(({ item }) => ('messageId' in item ? [messages.get(item.messageId)!] : []));
  const projection = (from: number): OrchestrationV2ThreadProjection => {
    const shell = threads.get(threadId)!;
    const known = Object.fromEntries(
      Object.keys(v2Projection.thread).map((key) => [key, shell[key as keyof OrchestrationV2ThreadShell]]),
    ) as unknown as OrchestrationV2ThreadProjection['thread'];
    const visibleTurnItems = rows(from, items.length);
    return {
      ...v2Projection,
      thread: known,
      runs: [
        ...runs.filter((run) => visibleTurnItems.some(({ item }) => item.runId === run.id) || run === runs.at(-1)),
        ...queue,
      ],
      messages: [...messagesOf(visibleTurnItems), ...queue.map((run) => messages.get(run.userMessageId)!)],
      turnItems: visibleTurnItems.map(({ item }) => item),
      visibleTurnItems,
      runtimeRequests: [...requests.values()],
      updatedAt: shell.updatedAt,
    };
  };
  const cursor = (from: number) => ({ cursor: from > 0 ? String(from) : null, more: from > 0 });

  const putMessage = (item: OrchestrationV2TurnItem) => {
    if (item.type !== 'user_message' && item.type !== 'assistant_message') return;
    const at = item.startedAt ?? item.updatedAt;
    const message: OrchestrationV2ConversationMessage = {
      createdBy: item.type === 'user_message' ? 'user' : 'agent',
      creationSource: 'web',
      id: item.messageId,
      threadId,
      runId: item.runId,
      nodeId: null,
      role: item.type === 'user_message' ? 'user' : 'assistant',
      text: item.text,
      attachments: [],
      streaming: item.type === 'assistant_message' && item.streaming,
      createdAt: at,
      updatedAt: item.updatedAt,
    };
    messages.set(message.id, message);
    event('message.updated', message);
  };
  const putRun = (run: OrchestrationV2Run, isNew: boolean) => {
    if (isNew) runs.push(run);
    else runs[runs.length - 1] = run;
    event(isNew ? 'run.created' : 'run.updated', run);
  };
  const newRun = (
    fields: Pick<OrchestrationV2Run, 'id' | 'ordinal' | 'userMessageId' | 'status' | 'requestedAt' | 'startedAt'>,
  ): OrchestrationV2Run => {
    const shell = threads.get(threadId)!;
    return {
      threadId,
      providerInstanceId: shell.providerInstanceId,
      modelSelection: shell.modelSelection,
      providerThreadId: null,
      rootNodeId: null,
      activeAttemptId: null,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
      ...fields,
    };
  };
  const place = (id: string) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(`no item ${id}`);
    return index;
  };

  return {
    items,
    startRun(at: DateTime.Utc, userMessageId?: string) {
      const ordinal = runs.length + 1;
      putRun(
        newRun({
          id: RunId.make(`${threadId}-run-${ordinal}`),
          ordinal,
          userMessageId: MessageId.make(userMessageId ?? `${threadId}-item-${items.length}-message`),
          status: 'running',
          requestedAt: at,
          startedAt: at,
        }),
        true,
      );
    },
    enqueue(text: string) {
      const now = DateTime.nowUnsafe();
      queued += 1;
      const id = RunId.make(`${threadId}-queued-${queued}`);
      const message: OrchestrationV2ConversationMessage = {
        createdBy: 'user',
        creationSource: 'web',
        id: MessageId.make(`${id}-message`),
        threadId,
        runId: id,
        nodeId: null,
        role: 'user',
        text,
        attachments: [],
        streaming: false,
        createdAt: now,
        updatedAt: now,
      };
      messages.set(message.id, message);
      event('message.updated', message);
      // Behind every run there will be: a queued run has no place among the items yet.
      const run = newRun({
        id,
        ordinal: 1_000_000 + queued,
        userMessageId: message.id,
        status: 'queued',
        requestedAt: now,
        startedAt: null,
      });
      queue.push(run);
      event('run.created', run);
      return id as string;
    },
    dequeue(runId: string) {
      const index = queue.findIndex(({ id }) => id === runId);
      if (index < 0) return false;
      const [run] = queue.splice(index, 1);
      event('run.updated', { ...run!, status: 'cancelled', completedAt: DateTime.nowUnsafe() });
      return true;
    },
    endRun(at: DateTime.Utc, status: OrchestrationV2Run['status'] = 'completed') {
      putRun({ ...runs.at(-1)!, status, completedAt: at }, false);
    },
    get runId() {
      return runs.at(-1)?.id ?? null;
    },
    say(message: { readonly id?: string; readonly text: string }, inputIntent: 'turn_start' | 'steer') {
      const now = DateTime.nowUnsafe();
      this.add(
        {
          type: 'user_message',
          createdBy: 'user',
          creationSource: 'web',
          inputIntent,
          text: message.text,
          attachments: [],
          startedAt: now,
          completedAt: now,
          updatedAt: now,
        },
        message.id,
      );
    },
    add(body: ItemBody, messageId?: string) {
      const ordinal = items.length;
      const id = TurnItemId.make(`${threadId}-item-${ordinal}`);
      const isMessage = body.type === 'user_message' || body.type === 'assistant_message';
      const item = {
        ...BASE,
        runId: runs.at(-1)?.id ?? null,
        ...body,
        ...(isMessage ? { messageId: MessageId.make(messageId ?? `${id}-message`) } : {}),
        id,
        threadId,
        ordinal,
      } as OrchestrationV2TurnItem;
      items.push(item);
      putMessage(item);
      event('turn-item.updated', item);
      return id as string;
    },
    change(id: string, fields: Partial<ItemBody>) {
      const index = place(id);
      items[index] = { ...items[index]!, ...fields } as OrchestrationV2TurnItem;
      putMessage(items[index]!);
      event('turn-item.updated', items[index]);
    },
    ask(kind: AskKind) {
      const { capability, body } = ASKS[kind];
      const now = DateTime.nowUnsafe();
      const id = RuntimeRequestId.make(`${threadId}-request-${requests.size + 1}`);
      const request: OrchestrationV2RuntimeRequest = {
        id,
        nodeId: NodeId.make(`${id}-node`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: body.type === 'approval_request' ? body.requestKind : 'user_input',
        status: 'pending',
        responseCapability:
          capability === 'live'
            ? { type: capability, providerSessionId: ProviderSessionId.make('session') }
            : capability === 'message'
              ? { type: capability }
              : { type: capability, reason: 'The provider was restarted.' },
        createdAt: now,
        resolvedAt: null,
      };
      this.add({ ...body, requestId: id, status: 'waiting', startedAt: now, updatedAt: now } as ItemBody);
      requests.set(id, request);
      event('runtime-request.updated', request);
      return id;
    },
    settle(id: string, fields: Pick<OrchestrationV2RuntimeRequest, 'status' | 'decision' | 'answers'>) {
      const request = requests.get(id);
      if (request?.status !== 'pending') return false;
      const now = DateTime.nowUnsafe();
      requests.set(id, { ...request, ...fields, resolvedAt: now });
      event('runtime-request.updated', requests.get(id));
      const item = items.find((candidate) => 'requestId' in candidate && candidate.requestId === id)!;
      this.change(item.id, {
        status: fields.status === 'resolved' ? 'completed' : 'cancelled',
        completedAt: now,
        updatedAt: now,
      });
      return true;
    },
    get waiting() {
      return [...requests.values()].filter((request) => request.status === 'pending');
    },
    write(id: string, chunk: string, done = false) {
      const index = place(id);
      const item = items[index]!;
      if (item.type !== 'assistant_message' && item.type !== 'reasoning') throw new Error(`${item.type} has no text`);
      const now = DateTime.nowUnsafe();
      const ended = done ? { streaming: false, status: 'completed' as const, completedAt: now } : {};
      items[index] = { ...item, text: item.text + chunk, updatedAt: now, ...ended };
      const text = { offset: item.text.length, chunk, occurredAt: now, ...(done ? { done: true as const } : {}) };
      if (item.type === 'assistant_message') {
        const message = messages.get(item.messageId)!;
        messages.set(message.id, { ...message, text: message.text + chunk, streaming: !done, updatedAt: now });
        publish((next) => ({
          kind: 'text-delta',
          sequence: next,
          target: 'message',
          id: item.messageId,
          mirrorItemId: item.id,
          ...text,
        }));
      } else publish((next) => ({ kind: 'text-delta', sequence: next, target: 'turn-item', id: item.id, ...text }));
    },
    newest() {
      const from = Math.max(0, items.length - PAGE);
      const { cursor: historyCursor, more: hasMoreHistory } = cursor(from);
      return encodeBounded({
        snapshotSequence: sequence,
        eventLogId,
        projection: projection(from),
        historyCursor,
        hasMoreHistory,
        latestLocalTurnOrdinal: items.at(-1)?.ordinal ?? null,
      });
    },
    page(end: number) {
      const from = Math.max(0, end - PAGE);
      const page = rows(from, end);
      const { cursor: nextCursor, more: hasMoreHistory } = cursor(from);
      return encodePage({
        snapshotSequence: sequence,
        items: page,
        messages: messagesOf(page),
        nextCursor,
        hasMoreHistory,
      });
    },
    /** Steps that were kept back: the last ones before the cursor, down to the step that stands for them. */
    work(anchorId: string, cursor: string) {
      const end = Number(cursor.slice('work-'.length));
      const anchor = place(anchorId);
      const from = Math.max(anchor + 1, end - WORK_PAGE);
      const more = from > anchor + 1;
      return encodePage({
        snapshotSequence: sequence,
        items: allRows(from, end),
        messages: [],
        nextCursor: more ? `work-${from}` : null,
        hasMoreHistory: more,
      });
    },
    get keepBack() {
      return keepBack;
    },
    set keepBack(value: boolean) {
      keepBack = value;
    },
    follow(after: number | undefined, send: (item: StreamItem) => void) {
      if (after === undefined) {
        const from = Math.max(0, items.length - PAGE);
        const { cursor: historyCursor, more: hasMoreHistory } = cursor(from);
        send({
          kind: 'snapshot',
          snapshotSequence: sequence,
          projection: projection(from),
          historyCursor,
          hasMoreHistory,
          latestLocalTurnOrdinal: items.at(-1)?.ordinal ?? null,
        });
      } else for (const item of log) if (item.sequence > after) send(item);
      send({ kind: 'synchronized', eventLogId });
      listeners.add(send);
      return () => void listeners.delete(send);
    },
  };
}
