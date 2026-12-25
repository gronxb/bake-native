// Threads to look at: one of each state, and enough settled ones to scroll.
import { ProjectId, RunId } from '@t3tools/contracts/baseSchemas';
import { type Conversations, type ThreadFields, minutesAgo } from './conversations.ts';

const garden = ProjectId.make('garden');
const at = (minutes: number): ThreadFields => ({
  createdAt: minutesAgo(minutes + 30),
  updatedAt: minutesAgo(minutes),
  latestUserMessageAt: minutesAgo(minutes),
  lastVisitedAt: minutesAgo(minutes),
});
const run = (id: string) => ({ latestRunId: RunId.make(`${id}-run`), activeRunId: RunId.make(`${id}-run`) });

export function addSampleThreads(conversations: Conversations, settled = 40) {
  const add = (id: string, title: string, minutes: number, fields: ThreadFields = {}) =>
    conversations.setThread(id, { title, ...at(minutes), ...fields });
  add('release', 'Prepare the 2.4 release notes', 200, { pinnedAt: minutesAgo(500), projectId: garden });
  add('login', 'Fix the login redirect loop', 2, { status: 'running', ...run('login') });
  add('cache', 'Cache the product list for five minutes', 14);
  add('korean', '한국어 검색에서 띄어쓰기가 무시되는 문제', 55, { projectId: garden });
  add(
    'long',
    'Move the image upload to a background queue and show its progress in the header without blocking navigation',
    130,
    { projectId: garden },
  );
  add('failed', 'Upgrade the database driver', 300, {
    status: 'failed',
    latestRunId: RunId.make('failed-run'),
    latestRunRequestedAt: minutesAgo(310),
    latestRunStartedAt: minutesAgo(310),
    latestRunCompletedAt: minutesAgo(300),
    lastError: 'The provider stopped answering.',
    lastVisitedAt: minutesAgo(400),
  });
  for (let index = 1; index <= settled; index += 1)
    add(`settled-${index}`, `Finished task ${index}`, 1440 + index * 60, {
      settledOverride: 'settled',
      settledAt: minutesAgo(1400 + index * 60),
    });
}
