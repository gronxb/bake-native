// The rows of the thread list. T3 Code's shared code decides which threads show, in which section
// and in which order; this file only turns them into plain rows.
import { formatCompactRelativeTime } from '@t3tools/client-runtime/relative-time';
import type { EnvironmentProject, EnvironmentThreadShell } from '@t3tools/client-runtime/state/shell';
import { partitionThreadList } from '@t3tools/client-runtime/state/thread-list';
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from '@t3tools/client-runtime/state/thread-status';
import { mSource } from 'gt-i18n';

export type ThreadTone = 'quiet' | 'busy' | 'attention' | 'done' | 'problem';

export interface ThreadRow {
  readonly key: string;
  readonly serverId: string;
  readonly threadId: string;
  readonly title: string;
  readonly project: string;
  readonly time: string;
  /** What the thread is doing, or null when there is nothing to say. */
  readonly status: string | null;
  readonly tone: ThreadTone;
}

export interface ThreadSection {
  readonly id: 'pinned' | 'active' | 'snoozed' | 'settled';
  readonly title: string;
  readonly threads: readonly ThreadRow[];
}

const STATUS: Record<ThreadListStatus, readonly [string | null, ThreadTone]> = {
  connecting: ['Connecting', 'quiet'],
  reconnecting: ['Reconnecting', 'quiet'],
  offline: ['Offline', 'quiet'],
  approval: ['Needs approval', 'attention'],
  input: ['Asks a question', 'attention'],
  action: ['Waits for you', 'attention'],
  request: ['Guest message', 'attention'],
  preparing: ['Preparing', 'busy'],
  working: ['Working', 'busy'],
  waiting: ['Waiting', 'busy'],
  failed: ['Failed', 'problem'],
  limited: ['Usage limit', 'problem'],
  ready: [null, 'quiet'],
};

export function threadSections(
  threads: readonly EnvironmentThreadShell[],
  projects: readonly EnvironmentProject[],
  nowMs: number,
): readonly ThreadSection[] {
  const projectNames = new Map(projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]));
  const row = (thread: EnvironmentThreadShell): ThreadRow => {
    const status = resolveThreadListRowStatus(thread);
    const [label, tone] =
      status === 'ready' && hasUnseenCompletion(thread) ? (['Done', 'done'] as const) : STATUS[status];
    return {
      key: `${thread.environmentId}:${thread.id}`,
      serverId: thread.environmentId,
      threadId: thread.id,
      title: thread.title,
      project: projectNames.get(`${thread.environmentId}:${thread.projectId}`) ?? '',
      time: formatCompactRelativeTime(thread.latestUserMessageAt ?? thread.updatedAt, mSource, nowMs),
      status: label,
      tone,
    };
  };
  const parts = partitionThreadList({ threads, now: new Date(nowMs).toISOString() });
  const sections = [
    { id: 'pinned', title: 'Pinned', threads: parts.pinnedThreads },
    { id: 'active', title: 'Active', threads: parts.activeThreads },
    { id: 'snoozed', title: 'Snoozed', threads: parts.snoozedThreads },
    { id: 'settled', title: 'Settled', threads: parts.settledThreads },
  ] as const;
  return sections
    .filter((section) => section.threads.length > 0)
    .map((section) => ({ ...section, threads: section.threads.map(row) }));
}
