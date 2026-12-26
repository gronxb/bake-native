// Writing into one thread: the draft, sending, stopping and the model.
import { EnvironmentRegistry } from '@t3tools/client-runtime/connection';
import {
  interruptThreadTurn,
  respondToThreadApproval,
  startThreadTurn,
  updateThreadMetadata,
} from '@t3tools/client-runtime/operations';
import { appendUnsentAnswers } from '@t3tools/client-runtime/state/thread-requests';
import { resolveComposerDispatchMode } from '@t3tools/client-runtime/state/composer-dispatch';
import { CommandId, EnvironmentId, MessageId, type RunId, ThreadId } from '@t3tools/contracts/baseSchemas';
import type { ModelSelection } from '@t3tools/contracts/modelSelection';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Atom from 'effect/reactivity/Atom';
import { type ModelChoice, modelChoices, modelKey } from '../state/models.ts';
import type { Store } from '../state/store.ts';
import { words } from './problem.ts';
import type { ClientParts } from './thread-view.ts';

export interface ComposerState {
  readonly text: string;
  /** A message that left the field and that the server has not taken yet. */
  readonly sending: string | null;
  /** Why the last message, stop or model choice failed. A message that failed is back in `text`. */
  readonly problem: string | null;
  /** The agent works, so it can be stopped, and a message goes into the running work. */
  readonly running: boolean;
  readonly stopping: boolean;
  /** The agent waits for an approval. A message declines it, or the agent would never read the message. */
  readonly declines: boolean;
  readonly model: { readonly key: string; readonly name: string } | null;
}

export interface Composer {
  readonly state: Store<ComposerState>;
  readonly models: Store<readonly ModelChoice[]>;
  write(text: string): void;
  /** Adds words that were written elsewhere and would be lost, below what is in the field. */
  keep(words: readonly string[]): void;
  send(): Promise<void>;
  stop(): Promise<void>;
  chooseModel(key: string): Promise<void>;
}

interface Draft {
  readonly text: string;
  readonly sending: string | null;
  readonly problem: string | null;
  readonly stopping: RunId | null;
  readonly model: ModelSelection | null;
}

const WORKING: ReadonlySet<string> = new Set(['preparing', 'starting', 'running', 'waiting']);
const isRefusal = (error: unknown) =>
  (error as { readonly _tag?: string } | null)?._tag === 'OrchestrationV2DispatchCommandError';

export function createComposer(client: ClientParts, serverId: string, id: string): Composer {
  const { atoms, runtime, registry, store } = client;
  const environmentId = EnvironmentId.make(serverId);
  const threadId = ThreadId.make(id);
  const ref = { environmentId, threadId };

  const draft = Atom.make<Draft>({ text: '', sending: null, problem: null, stopping: null, model: null }).pipe(
    Atom.keepAlive,
  );
  const update = (fields: Partial<Draft>) => registry.set(draft, { ...registry.get(draft), ...fields });
  const shell = atoms.threads.threadShellAtom(ref);
  const providers = atoms.servers.providersValueAtom(environmentId);

  /** The run that Stop ends. */
  const activeRun = Atom.make((get): RunId | null => {
    const state = Option.getOrNull(AsyncResult.value(get(atoms.threadState.stateAtom(environmentId, threadId))));
    const thread = state && Option.getOrNull(state.data);
    return thread?.runs.findLast((run) => WORKING.has(run.status))?.id ?? null;
  });
  const approvals = Atom.make((get) =>
    (get(atoms.details.pendingRequestsAtom(ref))?.approvals ?? []).filter(
      (approval) => approval.responseCapability === 'live',
    ),
  );
  const models = Atom.make((get) => modelChoices(get(providers) ?? []));
  const state = Atom.make((get): ComposerState => {
    const { text, sending, problem, stopping, model } = get(draft);
    const run = get(activeRun);
    const selection = model ?? get(shell)?.modelSelection;
    const key = selection && modelKey(selection);
    return {
      text,
      sending,
      problem,
      running: run !== null,
      stopping: run !== null && run === stopping,
      declines: get(approvals).length > 0,
      model:
        selection && key
          ? { key, name: get(models).find((choice) => choice.key === key)?.name ?? selection.model }
          : null,
    };
  });

  const onServer = <A, Error, Needs>(effect: Effect.Effect<A, Error, Needs>) =>
    Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (servers) => servers.run(environmentId, effect));

  /** The last message without a reply. Sent again unchanged, it keeps its ids, so the server takes it once. */
  let failed: { readonly text: string; readonly commandId: CommandId; readonly messageId: MessageId } | null = null;

  return {
    state: store(state),
    models: store(models),
    write: (text) => update({ text, problem: null }),
    keep: (unsent) => {
      if (unsent.length > 0) update({ text: appendUnsentAnswers(registry.get(draft).text, unsent) });
    },
    async send() {
      const { text: written, sending, model } = registry.get(draft);
      const text = written.trim();
      const thread = registry.get(shell);
      if (!text || sending !== null || !thread) return;
      const message =
        failed?.text === text
          ? failed
          : { text, commandId: CommandId.make(crypto.randomUUID()), messageId: MessageId.make(crypto.randomUUID()) };
      update({ text: '', sending: text, problem: null });
      try {
        for (const { requestId } of registry.get(approvals))
          await runtime.runPromise(onServer(respondToThreadApproval({ threadId, requestId, decision: 'decline' })));
        await runtime.runPromise(
          onServer(
            startThreadTurn({
              commandId: message.commandId,
              threadId,
              message: { messageId: message.messageId, role: 'user', text, attachments: [] },
              modelSelection: model ?? thread.modelSelection,
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              dispatchMode: resolveComposerDispatchMode({
                running: registry.get(activeRun) !== null,
                alternateModifier: false,
              }),
              waitForSession: true,
            }),
          ),
        );
        failed = null;
        update({ sending: null, ...(registry.get(draft).model === model ? { model: null } : {}) });
      } catch (error) {
        // A server that said no remembers the id; one that said nothing may have the message already.
        failed = isRefusal(error) ? null : message;
        // What was typed meanwhile stays, below the message that did not go.
        const typed = registry.get(draft).text;
        update({ text: typed ? `${text}\n\n${typed}` : text, sending: null, problem: words(error) });
      }
    },
    async stop() {
      const runId = registry.get(activeRun);
      if (runId === null || registry.get(draft).stopping === runId) return;
      update({ stopping: runId, problem: null });
      try {
        await runtime.runPromise(onServer(interruptThreadTurn({ threadId, runId })));
      } catch (error) {
        update({ stopping: null, problem: words(error) });
      }
    },
    async chooseModel(key) {
      const choice = registry.get(models).find((candidate) => candidate.key === key);
      const current = registry.get(shell)?.modelSelection;
      if (!choice || !current) return;
      // The choice of the thread keeps its options, such as the effort.
      if (modelKey(current) === key) return update({ model: null, problem: null });
      update({ model: choice.selection, problem: null });
      // Another provider replaces the session, so that choice waits for the next message, as in T3 Code.
      if (choice.selection.instanceId !== current.instanceId) return;
      try {
        await runtime.runPromise(onServer(updateThreadMetadata({ threadId, modelSelection: choice.selection })));
        if (registry.get(draft).model === choice.selection) update({ model: null });
      } catch (error) {
        update({ model: null, problem: words(error) });
      }
    },
  };
}
