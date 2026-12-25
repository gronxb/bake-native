// One thread as the screens see it: its rows, how loading goes, and what can be asked for.
import { EnvironmentRegistry } from '@t3tools/client-runtime/connection';
import { request } from '@t3tools/client-runtime/rpc';
import { EnvironmentThreads, resolveThreadSyncPhase } from '@t3tools/client-runtime/state/threads';
import { EnvironmentId, ThreadId, TurnItemId } from '@t3tools/contracts/baseSchemas';
import { ORCHESTRATION_V2_WS_METHODS } from '@t3tools/contracts/orchestrationV2';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Atom from 'effect/reactivity/Atom';
import type * as AtomRegistry from 'effect/reactivity/AtomRegistry';
import type { Atoms, ConnectionLayer } from '../state/atoms.ts';
import { type MarkdownBlock, markdownBlocks } from '../state/markdown.ts';
import type { Store } from '../state/store.ts';
import { type Step, type TimelineRow, createTimelineRows, stepOf } from '../state/timeline.ts';

export interface ThreadStatus {
  /** `loading`: nothing to show yet. `syncing`: older rows are shown. `failed`: the reason is in `problem`. */
  readonly phase: 'loading' | 'syncing' | 'failed' | 'live' | 'deleted';
  readonly problem: string | null;
  readonly earlier: 'none' | 'more' | 'loading' | 'failed';
}

export interface ThreadView {
  readonly rows: Store<readonly TimelineRow[]>;
  readonly status: Store<ThreadStatus>;
  loadEarlier(): Promise<void>;
  /** Loads the steps the server kept back. */
  loadWork(itemIds: readonly string[]): Promise<void>;
  /** The step with the text the server left out; null when it is no longer there. */
  readStep(id: string): Promise<Step | null>;
  blocks(text: string): readonly MarkdownBlock[];
}

/** What the parts of the client share. */
export interface ClientParts {
  readonly atoms: Atoms;
  readonly runtime: ManagedRuntime.ManagedRuntime<Layer.Success<ConnectionLayer>, Layer.Error<ConnectionLayer>>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly store: <A>(atom: Atom.Atom<A>) => Store<A>;
}

export function createThreadView(client: ClientParts, serverId: string, id: string): ThreadView {
  const { atoms, runtime, store } = client;
  const environmentId = EnvironmentId.make(serverId);
  const threadId = ThreadId.make(id);
  const ref = { environmentId, threadId };
  const toRows = createTimelineRows();
  const stateAtom = atoms.threadState.stateAtom(environmentId, threadId);

  const rows = Atom.make((get): readonly TimelineRow[] => {
    const state = Option.getOrNull(AsyncResult.value(get(stateAtom)));
    const thread = state && Option.getOrNull(state.data);
    return thread ? toRows(get(atoms.details.visibleTurnItemsAtom(ref)), thread.runs) : [];
  });
  const status = Atom.make((get): ThreadStatus => {
    const state = Option.getOrNull(AsyncResult.value(get(stateAtom)));
    if (!state) return { phase: 'loading', problem: null, earlier: 'none' };
    const problem = Option.getOrNull(state.error);
    const phase =
      state.status === 'deleted'
        ? 'deleted'
        : resolveThreadSyncPhase({
            detailExists: Option.isSome(state.data),
            shellExists: true,
            status: state.status,
            hasError: problem !== null,
          });
    const { history } = state;
    return {
      phase: phase === 'loading' && problem ? 'failed' : (phase ?? 'live'),
      problem: problem?.message ?? history.error,
      earlier: history.loading ? 'loading' : history.error ? 'failed' : history.hasMoreHistory ? 'more' : 'none',
    };
  }).pipe(
    Atom.withEquality<ThreadStatus>(
      (a, b) => a.phase === b.phase && a.problem === b.problem && a.earlier === b.earlier,
    ),
  );

  const load = (workAnchorId?: string) =>
    runtime.runPromise(
      Effect.flatMap(EnvironmentThreads.EnvironmentThreads, (threads) => threads.loadEarlier(ref, { workAnchorId })),
    );
  return {
    rows: store(rows),
    status: store(status),
    // A failure is in `status`; there is nothing else to do with it here.
    loadEarlier: async () => void (await load()),
    async loadWork(itemIds) {
      for (const itemId of itemIds) {
        const result = await load(itemId);
        if (result._tag === 'error') throw new Error(result.message);
      }
    },
    readStep: (itemId) =>
      runtime.runPromise(
        Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (servers) =>
          servers.run(
            environmentId,
            request(ORCHESTRATION_V2_WS_METHODS.getTurnItem, { threadId, itemId: TurnItemId.make(itemId) }),
          ),
        ).pipe(Effect.map(({ item }) => item && stepOf(item))),
      ),
    blocks: markdownBlocks,
  };
}
