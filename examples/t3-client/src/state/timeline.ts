// The rows of one thread, made from T3 Code's turn items: what the person wrote, the work of a
// turn (folded once the turn is over, as in T3 Code), the answer, and notices.
import type { OrchestrationV2ThreadProjection, OrchestrationV2TurnItem } from '@t3tools/contracts/orchestrationV2';
import { questionAnswerEntries } from '@t3tools/shared/questionAnswers';
import { formatDuration } from '@t3tools/shared/orchestrationTiming';
import { dynamicToolTitle } from '@t3tools/shared/toolActivity';
import { commandIndicatesFailure } from '@t3tools/shared/toolOutput';
import * as DateTime from 'effect/DateTime';

type Item = OrchestrationV2TurnItem;
type Projected = OrchestrationV2ThreadProjection['visibleTurnItems'];
type Run = OrchestrationV2ThreadProjection['runs'][number];

export type StepState = 'running' | 'done' | 'failed' | 'stopped';
export type StepKind = 'command' | 'edit' | 'search' | 'web' | 'thought' | 'tool' | 'agent' | 'message' | 'question';

/** One thing the agent did. */
export interface Step {
  readonly id: string;
  readonly kind: StepKind;
  readonly state: StepState;
  readonly label: string;
  readonly added?: number;
  readonly removed?: number;
  /** What the step shows when it is opened. `diff` colours lines by their first character. */
  readonly detail?: { readonly text: string; readonly as: 'markdown' | 'output' | 'diff' };
  /** The server left out the text; `readStep` fetches it. */
  readonly detailOnServer: boolean;
}

export type TimelineRow =
  | { readonly kind: 'user'; readonly key: string; readonly text: string }
  | {
      readonly kind: 'work';
      readonly key: string;
      readonly label: string;
      readonly steps: readonly Step[];
      /** Items the server kept back; opening the row loads them. */
      readonly deferred: readonly string[];
    }
  | { readonly kind: 'step'; readonly key: string; readonly step: Step }
  | { readonly kind: 'working'; readonly key: string; readonly sinceMs: number }
  | { readonly kind: 'answer'; readonly key: string; readonly text: string; readonly live: boolean }
  | {
      readonly kind: 'todo';
      readonly key: string;
      readonly steps: readonly { readonly id: string; readonly text: string; readonly status: string }[];
    }
  | { readonly kind: 'notice'; readonly key: string; readonly text: string; readonly problem: boolean };

const millis = (time: DateTime.Utc | null | undefined) => (time ? DateTime.toEpochMillis(time) : null);
const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path;

function stepState(item: Item): StepState {
  switch (item.status) {
    case 'pending':
    case 'running':
    case 'waiting':
      return 'running';
    case 'failed':
      return 'failed';
    case 'cancelled':
    case 'interrupted':
      return 'stopped';
    default:
      return 'done';
  }
}

const EDITS = { create: 'Created', delete: 'Deleted', move: 'Moved', edit: 'Edited' } as const;
const detail = (text: string | null | undefined, as: 'markdown' | 'output' | 'diff') =>
  text?.trim() ? { detail: { text, as } } : {};

/** The step an item is shown as, or null when it is no step. */
export function stepOf(item: Item): Step | null {
  const base = { id: item.id as string, state: stepState(item), detailOnServer: false };
  switch (item.type) {
    case 'command_execution':
      return {
        ...base,
        kind: 'command',
        state: base.state === 'done' && commandIndicatesFailure(item) ? 'failed' : base.state,
        label: item.description?.trim() || item.input.trim(),
        detailOnServer: item.outputOmitted === true,
        ...detail(`$ ${item.input.trim()}\n${item.output ?? ''}`, 'output'),
      };
    case 'file_change': {
      const files = item.changes?.length ?? 1;
      return {
        ...base,
        kind: 'edit',
        label: `${EDITS[item.operation ?? 'edit']} ${fileName(item.fileName)}${files > 1 ? ` and ${files - 1} more` : ''}`,
        ...(item.additions === undefined ? {} : { added: item.additions }),
        ...(item.deletions === undefined ? {} : { removed: item.deletions }),
        ...detail(item.diffStr, 'diff'),
      };
    }
    case 'file_search':
      return {
        ...base,
        kind: 'search',
        label: item.pattern ? `Searched ${item.pattern}` : 'Searched files',
        ...detail(item.results?.map((result) => result.fileName).join('\n'), 'output'),
      };
    case 'web_search':
      return {
        ...base,
        kind: 'web',
        label: item.patterns?.length ? `Searched the web for ${item.patterns.join(', ')}` : 'Searched the web',
        ...detail(
          item.results?.map((result) => `- [${result.title ?? result.url}](${result.url ?? ''})`).join('\n'),
          'markdown',
        ),
      };
    case 'reasoning':
      return {
        ...base,
        kind: 'thought',
        label: item.text.trim().replace(/\s+/g, ' ') || 'Thinking',
        detailOnServer: item.textOmitted !== undefined,
        ...detail(item.text, 'markdown'),
      };
    case 'dynamic_tool':
      return {
        ...base,
        kind: 'tool',
        label: item.title ?? dynamicToolTitle(item.toolName, item.input, item.title) ?? item.toolName ?? 'Tool',
        detailOnServer: item.outputOmitted === true,
        ...detail(
          typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? item.input ?? null, null, 2),
          'output',
        ),
      };
    case 'subagent':
      return {
        ...base,
        kind: 'agent',
        label: item.title ?? (item.prompt.trim().replace(/\s+/g, ' ') || 'Agent'),
        detailOnServer: item.resultOmitted !== undefined || item.promptOmitted !== undefined,
        ...detail(item.result ?? item.progress, 'markdown'),
      };
    case 'user_input_request': {
      // A request that still waits is shown over the message field.
      if (!item.questionAnswer) return null;
      const answers = questionAnswerEntries(item.questionAnswer, item.questions).map((entry) => ({
        question: entry.question,
        text: entry.noneSelected ? 'None of these' : entry.text,
      }));
      return {
        ...base,
        kind: 'question',
        label: `You answered: ${answers.map(({ text }) => text).join(' · ')}`,
        ...detail(answers.map(({ question, text }) => `${question}\n${text}`).join('\n\n'), 'output'),
      };
    }
    default:
      return null;
  }
}

function noticeOf(item: Item): { text: string; problem: boolean } | null {
  switch (item.type) {
    case 'error':
      return { text: item.failure.message, problem: true };
    case 'system_notice':
      return { text: item.message, problem: item.level === 'error' };
    case 'compaction':
      return { text: 'Earlier messages were summarised', problem: false };
    case 'run_interrupt_result':
      return { text: 'Stopped', problem: false };
    default:
      return null;
  }
}

/** Reuses the value made for the same key while its inputs are the same objects. */
function reuse<Value>() {
  const held = new Map<string, { readonly inputs: readonly unknown[]; readonly value: Value }>();
  return (key: string, inputs: readonly unknown[], make: () => Value): Value => {
    const known = held.get(key);
    if (known?.inputs.length === inputs.length && known.inputs.every((input, index) => input === inputs[index]))
      return known.value;
    const value = make();
    held.set(key, { inputs, value });
    return value;
  };
}

/**
 * Turns the items of a thread into rows. A row stays the same object until its own items change, so
 * a reply that streams redraws one row and not the list.
 */
export function createTimelineRows() {
  const row = reuse<TimelineRow | null>();
  const single = (item: Item) =>
    row(item.id, [item], () => {
      const key = item.id as string;
      if (item.type === 'user_message') return { kind: 'user', key, text: item.text };
      if (item.type === 'assistant_message')
        return item.text.trim() ? { kind: 'answer', key, text: item.text, live: item.streaming } : null;
      if (item.type === 'proposed_plan') return { kind: 'answer', key, text: item.markdown, live: item.streaming };
      if (item.type === 'todo_list') return { kind: 'todo', key, steps: item.steps };
      const step = stepOf(item);
      if (step) return { kind: 'step', key, step };
      const notice = noticeOf(item);
      return notice ? { kind: 'notice', key, ...notice } : null;
    });

  const work = (key: string, items: readonly Item[], answer: Item | undefined) =>
    row(key, [...items, answer?.completedAt], () => {
      const steps = items.flatMap((item): Step[] => {
        if (item.type === 'assistant_message')
          return item.text.trim()
            ? [
                {
                  id: item.id,
                  kind: 'message',
                  state: 'done',
                  label: item.text.trim().replace(/\s+/g, ' '),
                  detailOnServer: false,
                  detail: { text: item.text, as: 'markdown' },
                },
              ]
            : [];
        const step = stepOf(item);
        return step ? [step] : [];
      });
      const deferred = items.flatMap((item) => (item.deferredWork ? [item.id as string] : []));
      if (steps.length === 0 && deferred.length === 0) return null;
      const start = millis(items[0]!.startedAt);
      const end = millis(answer?.completedAt ?? items.at(-1)!.completedAt);
      const label =
        start !== null && end !== null && end > start ? `Worked for ${formatDuration(end - start)}` : 'Work';
      return { kind: 'work', key, label, steps, deferred };
    });

  return (visible: Projected, runs: readonly Run[]): readonly TimelineRow[] => {
    const active = new Map(runs.filter((run) => run.startedAt && !run.completedAt).map((run) => [run.id, run]));
    const rows: TimelineRow[] = [];
    const push = (next: TimelineRow | null) => next && rows.push(next);
    for (let start = 0; start < visible.length;) {
      const runId = visible[start]!.item.runId;
      let end = start + 1;
      while (runId !== null && end < visible.length && visible[end]!.item.runId === runId) end += 1;
      const items = visible.slice(start, end).map((entry) => entry.item);
      start = end;
      const running = runId === null ? undefined : active.get(runId);
      if (runId === null || running) {
        for (const item of items) push(single(item));
        const since = millis(running?.startedAt);
        if (running && since !== null)
          push(row(`${runId}:working`, [since], () => ({ kind: 'working', key: `${runId}:working`, sinceMs: since })));
        continue;
      }
      const answer = items.findLast((item) => item.type === 'assistant_message' && item.text.trim() !== '');
      const folded = items.filter(
        (item) =>
          item !== answer &&
          // An answer of the person stays in sight, like a message.
          item.type !== 'user_input_request' &&
          (stepOf(item) || item.type === 'assistant_message'),
      );
      let placed = folded.length === 0;
      for (const item of items) {
        if (item !== answer && folded.includes(item)) {
          if (!placed) push(work(`${runId}:work`, folded, answer));
          placed = true;
        } else push(single(item));
      }
    }
    return rows;
  };
}
