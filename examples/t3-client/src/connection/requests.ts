// The agent's requests in one thread, and the person's replies.
import { EnvironmentRegistry } from '@t3tools/client-runtime/connection';
import {
  dismissThreadUserInput,
  respondToThreadApproval,
  respondToThreadUserInput,
} from '@t3tools/client-runtime/operations';
import {
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from '@t3tools/client-runtime/state/pending-user-input';
import { displacedCustomAnswer } from '@t3tools/client-runtime/state/thread-requests';
import { EnvironmentId, RuntimeRequestId, ThreadId } from '@t3tools/contracts/baseSchemas';
import type { ProviderApprovalDecision } from '@t3tools/contracts/providerPolicy';
import * as Effect from 'effect/Effect';
import * as Atom from 'effect/reactivity/Atom';
import { type Approval, type Drafts, type QuestionSet, answersOf, requestRows } from '../state/requests.ts';
import type { Store } from '../state/store.ts';
import { words } from './problem.ts';
import type { ClientParts } from './thread-view.ts';

export interface RequestsState {
  /** The request to show now; the others follow once it is answered. */
  readonly current: Approval | QuestionSet | null;
  readonly waiting: number;
  /** A reply is on its way. */
  readonly replying: boolean;
  readonly problem: string | null;
}

export interface Requests {
  readonly state: Store<RequestsState>;
  decide(requestId: string, decision: ProviderApprovalDecision): Promise<void>;
  choose(requestId: string, questionId: string, value: string): void;
  write(requestId: string, questionId: string, text: string): void;
  answer(requestId: string): Promise<void>;
  /** Leaves the questions without an answer. */
  dismiss(requestId: string): Promise<void>;
  /** These requests ended without an answer: what was written for them goes to `keep`. */
  closed(requestIds: readonly string[]): void;
}

interface Local {
  readonly drafts: Readonly<Record<string, Drafts>>;
  readonly replying: string | null;
  readonly problem: { readonly requestId: string; readonly text: string } | null;
}

type Reply = ReturnType<
  typeof respondToThreadApproval | typeof respondToThreadUserInput | typeof dismissThreadUserInput
>;

/** `keep` takes the words of an answer that will not be sent, so that they are not lost. */
export function createRequests(
  client: ClientParts,
  serverId: string,
  id: string,
  keep: (words: readonly string[]) => void,
): Requests {
  const { atoms, runtime, registry, store } = client;
  const environmentId = EnvironmentId.make(serverId);
  const threadId = ThreadId.make(id);

  const local = Atom.make<Local>({ drafts: {}, replying: null, problem: null }).pipe(Atom.keepAlive);
  const update = (fields: Partial<Local>) => registry.set(local, { ...registry.get(local), ...fields });
  const pending = atoms.details.pendingRequestsAtom({ environmentId, threadId });

  const state = Atom.make((get): RequestsState => {
    const { drafts, replying, problem } = get(local);
    const rows = requestRows(get(pending), drafts);
    const current = rows[0] ?? null;
    return {
      current,
      waiting: Math.max(0, rows.length - 1),
      replying: current !== null && replying === current.id,
      problem: problem !== null && problem.requestId === current?.id ? problem.text : null,
    };
  });

  const questionOf = (requestId: string, questionId: string) =>
    registry
      .get(pending)
      ?.userInputs.find((request) => request.requestId === requestId)
      ?.questions.find((question) => question.id === questionId);
  const change = (
    requestId: string,
    questionId: string,
    next: (question: NonNullable<ReturnType<typeof questionOf>>, draft: Drafts[string] | undefined) => Drafts[string],
  ) => {
    const question = questionOf(requestId, questionId);
    if (!question) return;
    const { drafts } = registry.get(local);
    const own = drafts[requestId] ?? {};
    const before = own[questionId];
    const after = next(question, before);
    update({ drafts: { ...drafts, [requestId]: { ...own, [questionId]: after } }, problem: null });
    return { before, after };
  };

  /**
   * Sends a reply. The request goes away when the server says it is settled, not before,
   * so its buttons stay off after a reply that was taken.
   */
  const reply = async (requestId: string, command: Reply) => {
    if (registry.get(local).replying === requestId) return;
    update({ replying: requestId, problem: null });
    try {
      await runtime.runPromise(
        Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (servers) => servers.run(environmentId, command)),
      );
    } catch (error) {
      const { replying } = registry.get(local);
      update({
        replying: replying === requestId ? null : replying,
        problem: { requestId, text: words(error) },
      });
    }
  };

  return {
    state: store(state),
    decide: (requestId, decision) =>
      reply(requestId, respondToThreadApproval({ threadId, requestId: RuntimeRequestId.make(requestId), decision })),
    choose(requestId, questionId, value) {
      const changed = change(requestId, questionId, (question, draft) =>
        togglePendingUserInputOptionSelection(question, draft, value),
      );
      const replaced = changed && displacedCustomAnswer(changed.before, changed.after);
      if (replaced) keep([replaced]);
    },
    write(requestId, questionId, text) {
      change(requestId, questionId, (question, draft) => setPendingUserInputCustomAnswer(question, draft, text));
    },
    closed(requestIds) {
      const { drafts } = registry.get(local);
      const ended = requestIds.filter((requestId) => drafts[requestId] !== undefined);
      if (ended.length === 0) return;
      keep(
        ended.flatMap((requestId) =>
          Object.values(drafts[requestId]!).flatMap(({ customAnswer }) => customAnswer?.trim() || []),
        ),
      );
      update({ drafts: Object.fromEntries(Object.entries(drafts).filter(([key]) => !ended.includes(key))) });
    },
    async answer(requestId) {
      const request = registry.get(pending)?.userInputs.find((candidate) => candidate.requestId === requestId);
      const answers = request && answersOf(request, registry.get(local).drafts[requestId] ?? {});
      if (!answers) return;
      await reply(
        requestId,
        respondToThreadUserInput({ threadId, requestId: RuntimeRequestId.make(requestId), answers }),
      );
    },
    dismiss: (requestId) =>
      reply(requestId, dismissThreadUserInput({ threadId, requestId: RuntimeRequestId.make(requestId) })),
  };
}
