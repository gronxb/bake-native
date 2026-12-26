// Messages to look at: a short finished talk, a long one, and an answer that is written live.
import * as DateTime from 'effect/DateTime';
import type { Conversations } from './conversations.ts';
import type { Timeline } from './timelines.ts';

const at = (minutesAgo: number) => DateTime.makeUnsafe(Date.now() - minutesAgo * 60_000);
const times = (minutes: number, seconds = 3) => ({
  startedAt: at(minutes),
  completedAt: at(minutes - seconds / 60),
  updatedAt: at(minutes - seconds / 60),
});

export const RICH_ANSWER = `The redirect loop came from the **session cookie**: it was written for \`/login\` only, so every other page saw no session and sent the browser back.

## What I changed

1. The cookie now uses \`Path=/\`.
2. The guard compares the *resolved* path, so \`/login?next=/\` no longer counts as another page.
   - Query strings are kept.
   - Fragments never reach the server.
3. Added a test for each case.

\`\`\`ts
export function guard(request: Request, session: Session | null): Response | null {
  const { pathname, search } = new URL(request.url);
  if (session !== null || pathname === '/login') return null; // nothing to do
  const next = encodeURIComponent(pathname + search);
  return Response.redirect(new URL(\`/login?next=\${next}\`, request.url), 302);
}
\`\`\`

> The old cookies stay in browsers until they expire. They do no harm, because the new one wins for every path.

| Case | Before | After |
| --- | --- | ---: |
| Signed out, \`/\` | loop | 1 redirect |
| Signed out, \`/login\` | loop | page |
| Signed in | page | page |

- [x] Unit tests
- [ ] A look at the staging server

See [RFC 6265, section 5.1.4](https://www.rfc-editor.org/rfc/rfc6265#section-5.1.4) for the path rule. 한국어 문장도 줄바꿈이 자연스러워야 합니다. ~~The old guard~~ is gone.`;

const ANSWERS = [
  RICH_ANSWER,
  'Done. The list is read from the cache now, and a write clears it.',
  `I looked at three places:

- \`src/products/list.ts\` reads the rows
- \`src/products/cache.ts\` keeps them for five minutes
- \`src/products/write.ts\` clears them

\`\`\`sql
SELECT id, title, price_cents, updated_at FROM products WHERE archived_at IS NULL AND shop_id = $1 ORDER BY updated_at DESC, id LIMIT 200;
\`\`\`

The query itself takes 3 ms, so the time went into building the page.`,
  '캐시를 적용했습니다. 상품을 고치면 바로 지워지고, 그렇지 않으면 5분 뒤에 다시 읽습니다.',
];
const REQUESTS = [
  'Signing in sends me back to the login page again and again. Can you find out why?',
  'Now cache the product list for five minutes.',
  'Which files did you look at, and is the query slow?',
  '한국어로 짧게 정리해 줘.',
];

/** One request, what was done for it, and the answer. */
function turn(timeline: Timeline, index: number, minutes: number) {
  const pick = index % ANSWERS.length;
  timeline.startRun(at(minutes));
  timeline.add({
    type: 'user_message',
    createdBy: 'user',
    creationSource: 'web',
    inputIntent: 'turn_start',
    text: `${REQUESTS[pick]}${index >= ANSWERS.length ? ` (${index + 1})` : ''}`,
    attachments: [],
    ...times(minutes, 0),
  });
  if (pick === 0) {
    timeline.add({
      type: 'reasoning',
      text: 'The loop needs two pages that send to each other. I start with the guard and the cookie.',
      streaming: false,
      ...times(minutes),
    });
    timeline.add({
      type: 'command_execution',
      input: 'rg -n "redirect" src',
      output: 'src/guard.ts:12:  return redirect("/login")\nsrc/login.ts:40:  return redirect(next)',
      exitCode: 0,
      ...times(minutes),
    });
    timeline.add({
      type: 'file_change',
      fileName: 'src/guard.ts',
      additions: 6,
      deletions: 3,
      operation: 'edit',
      diffStr: '@@ -10,5 +10,5 @@\n-  if (path === "/login") return null;\n+  if (pathname === "/login") return null;',
      ...times(minutes),
    });
    timeline.add({
      type: 'command_execution',
      input: 'pnpm test guard',
      output: Array.from({ length: 30 }, (_, line) => `ok ${line + 1} guard case ${line + 1}`).join('\n'),
      exitCode: index % 8 === 0 ? 0 : 1,
      status: index % 8 === 0 ? 'completed' : 'failed',
      ...times(minutes, 9),
    });
  }
  if (pick === 2) {
    timeline.add({ type: 'file_search', pattern: 'products/*.ts', results: [], ...times(minutes) });
    timeline.add({
      type: 'web_search',
      patterns: ['postgres order by index'],
      results: [
        { title: 'Indexes and ORDER BY', url: 'https://www.postgresql.org/docs/current/indexes-ordering.html' },
      ],
      ...times(minutes),
    });
  }
  timeline.add({
    type: 'assistant_message',
    text: ANSWERS[pick]!,
    streaming: false,
    ...times(minutes, 20),
  });
  timeline.endRun(at(minutes - 1));
}

export function addSampleMessages(conversations: Conversations, longTurns = 520) {
  for (let index = 0; index < 4; index += 1) turn(conversations.timeline('login'), index, 60 - index * 10);
  for (let index = 0; index < longTurns; index += 1)
    turn(conversations.timeline('cache'), index, (longTurns - index) * 5);
}

/** Writes an answer piece by piece, as a model would. Resolves when it is finished. */
export async function writeAnswer(
  timeline: Timeline,
  options: {
    readonly text?: string;
    readonly everyMs?: number;
    readonly message?: { readonly id: string; readonly text: string };
    /** Stops the answer where it is. */
    readonly signal?: AbortSignal;
  } = {},
) {
  const now = DateTime.nowUnsafe();
  timeline.startRun(now, options.message?.id);
  timeline.say(options.message ?? { text: 'Explain the change once more.' }, 'turn_start');
  const pause = () => new Promise((resolve) => setTimeout(resolve, options.everyMs ?? 40));
  const command = timeline.add({
    type: 'command_execution',
    input: 'git show --stat HEAD',
    status: 'running',
    startedAt: now,
    updatedAt: now,
  });
  await pause();
  timeline.change(command, {
    status: 'completed',
    output: ' src/guard.ts | 9 +++++----\n 1 file changed',
    exitCode: 0,
    completedAt: DateTime.nowUnsafe(),
  });
  const answer = timeline.add({
    type: 'assistant_message',
    text: '',
    streaming: true,
    status: 'running',
    startedAt: DateTime.nowUnsafe(),
    updatedAt: DateTime.nowUnsafe(),
  });
  const pieces = (options.text ?? RICH_ANSWER).match(/[\s\S]{1,12}/g) ?? [];
  for (const [index, piece] of pieces.entries()) {
    await pause();
    if (options.signal?.aborted) {
      const at = DateTime.nowUnsafe();
      timeline.change(answer, { streaming: false, status: 'interrupted', completedAt: at });
      timeline.add({ type: 'run_interrupt_result', message: 'Stopped', startedAt: at, completedAt: at });
      return timeline.endRun(at, 'interrupted');
    }
    timeline.write(answer, piece, index === pieces.length - 1);
  }
  timeline.endRun(DateTime.nowUnsafe());
}
