// What the agent asks the person: leave to do something, or an answer. As plain rows for the screens.
import {
  type PendingUserInputDraftAnswer,
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
} from '@t3tools/client-runtime/state/pending-user-input';
import {
  type ApprovalTextPart,
  type PendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
  approvalTextParts,
  seedUserInputDraftAnswers,
} from '@t3tools/client-runtime/state/thread-requests';
import type { ProviderApprovalDecision } from '@t3tools/contracts/providerPolicy';

export interface Approval {
  readonly kind: 'approval';
  readonly id: string;
  readonly title: string;
  /** What would run. `named` parts spell out a character that a screen does not draw. */
  readonly text: readonly ApprovalTextPart[];
  /** How many characters are left out between `text` and `end`. */
  readonly hidden: number;
  readonly end: readonly ApprovalTextPart[];
  /** The text may not fit its box, and its end may be the part that matters. */
  readonly scrolls: boolean;
  readonly notes: readonly string[];
  /** The agent still waits for the reply. */
  readonly open: boolean;
  readonly choices: readonly { readonly decision: ProviderApprovalDecision; readonly label: string }[];
}

export interface Question {
  readonly id: string;
  readonly header: string | null;
  readonly text: string;
  readonly multiple: boolean;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
    readonly description: string | null;
    readonly selected: boolean;
  }[];
  /** The person's own words; null where only the options count. */
  readonly own: string | null;
}

export interface QuestionSet {
  readonly kind: 'questions';
  readonly id: string;
  readonly questions: readonly Question[];
  readonly open: boolean;
  /** Every question that needs an answer has one. */
  readonly complete: boolean;
  readonly dismissible: boolean;
}

/** What the person chose or wrote so far, by question. */
export type Drafts = Record<string, PendingUserInputDraftAnswer>;
/** The value a chosen option is known by. */
const optionValue = (option: { readonly value?: string | undefined; readonly label: string }) =>
  option.value ?? option.label.trim();

const TITLES: Record<ThreadPendingApproval['requestKind'], string> = {
  command: 'Run this command?',
  'file-read': 'Read this file?',
  'file-change': 'Change these files?',
  'mcp-elicitation': 'Allow this tool?',
  permission: 'Allow this?',
};
const CHOICES: Approval['choices'] = [
  { decision: 'accept', label: 'Allow once' },
  { decision: 'acceptForSession', label: 'Allow for this session' },
  { decision: 'decline', label: 'Decline' },
];

function approvalOf(request: ThreadPendingApproval): Approval {
  const { parts, tail, hiddenLength, length } = approvalTextParts(request.detail ?? '');
  // A choice for the whole project changes the server's settings, which this app does not do.
  const offered = request.options?.filter((option) => option.scope !== 'project');
  return {
    kind: 'approval',
    id: request.requestId,
    title: request.appName ? `Allow ${request.appName}?` : TITLES[request.requestKind],
    text: parts,
    hidden: hiddenLength,
    end: tail,
    scrolls: length > 250 || (request.detail ?? '').split('\n').length > 7,
    notes: [request.reason, ...(offered ?? []).map((option) => option.warning)].filter((note) => note !== undefined),
    open: request.responseCapability === 'live',
    choices: offered?.map(({ decision, label }) => ({ decision, label })) ?? CHOICES,
  };
}

/** The answers as the server takes them; null while a question still needs one. */
export const answersOf = (request: ThreadPendingUserInput, drafts: Drafts) =>
  buildPendingUserInputAnswers(request.questions, seedUserInputDraftAnswers(request.questions, drafts));

function questionsOf(request: ThreadPendingUserInput, given: Drafts): QuestionSet {
  const drafts = seedUserInputDraftAnswers(request.questions, given);
  return {
    kind: 'questions',
    id: request.requestId,
    open: request.responseCapability !== 'not_resumable',
    complete: answersOf(request, given) !== null,
    dismissible: request.dismissible,
    questions: request.questions.map((question) => {
      const draft = drafts[question.id];
      return {
        id: question.id,
        header: question.header.trim() === question.question.trim() ? null : question.header,
        text: question.question,
        multiple: question.multiSelect,
        options: question.options.map((option) => ({
          value: optionValue(option),
          label: option.label,
          description: option.description === option.label ? null : option.description,
          selected: isPendingUserInputOptionSelected(question, draft, optionValue(option)),
        })),
        own: question.allowCustomAnswer === false ? null : (draft?.customAnswer ?? ''),
      };
    }),
  };
}

/** The requests in the order they came, approvals first: work stands still for them. */
export const requestRows = (
  pending: PendingThreadRequests | null,
  drafts: Readonly<Record<string, Drafts>>,
): readonly (Approval | QuestionSet)[] =>
  pending
    ? [
        ...pending.approvals.map(approvalOf),
        ...pending.userInputs.map((request) => questionsOf(request, drafts[request.requestId] ?? {})),
      ]
    : [];
