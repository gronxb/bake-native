// The Git state of every project of the test server: made up, and nothing touches a repository.
import type { VcsRef, VcsStatusLocalResult, VcsStatusRemoteResult } from '@t3tools/contracts/git';
import type { ReviewDiffPreviewInput, ReviewDiffPreviewSource } from '@t3tools/contracts/review';
import { WS_METHODS } from '@t3tools/contracts/rpc';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

const SHA = '5'.repeat(40);

/** One changed file, one new and one deleted, each with its own patch. */
const CHANGES = [
  {
    path: 'src/products/cache.ts',
    changeType: 'change' as const,
    additions: 2,
    deletions: 1,
    patch: `diff --git a/src/products/cache.ts b/src/products/cache.ts
index 1111111..2222222 100644
--- a/src/products/cache.ts
+++ b/src/products/cache.ts
@@ -1,5 +1,6 @@
-const FIVE_MINUTES = 5 * 60_000;
+const MINUTE = 60_000;
+const FIVE_MINUTES = 5 * MINUTE;
 
 export function fresh(savedAt: number, now = Date.now()) {
   return now - savedAt < FIVE_MINUTES;
 }
`,
  },
  {
    path: 'src/products/names.ts',
    changeType: 'new' as const,
    additions: 1,
    deletions: 0,
    patch: `diff --git a/src/products/names.ts b/src/products/names.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/products/names.ts
@@ -0,0 +1 @@
+export const NAMES = ['Lamp', '한국어 이름'];
`,
  },
  {
    path: 'src/old.ts',
    changeType: 'deleted' as const,
    additions: 0,
    deletions: 1,
    patch: `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 4444444..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-export const old = true;
`,
  },
];
/** A new file of 600 lines, one of them too long for any screen. */
const longChange = (): (typeof CHANGES)[number] => {
  const path = 'src/products/catalogue.ts';
  const lines = Array.from({ length: 600 }, (_, index) =>
    index === 1
      ? `export const SHOPS = [${Array.from({ length: 30 }, (_, shop) => `'Shop ${shop + 1}'`).join(', ')}];`
      : `export const PRODUCT_${index + 1} = { name: 'Lamp ${index + 1}', price: ${(index % 90) + 10} };`,
  );
  return {
    path,
    changeType: 'new',
    additions: lines.length,
    deletions: 0,
    patch: `diff --git a/${path} b/${path}
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ b/${path}
@@ -0,0 +1,${lines.length} @@
${lines.map((line) => `+${line}\n`).join('')}`,
  };
};

export function serveGit(host: FakeHost) {
  let changed = CHANGES;
  const sum = (of: 'additions' | 'deletions') => changed.reduce((total, change) => total + change[of], 0);
  let current = 'main';
  const names = ['main', 'feature/cache', 'fix/names'];
  const watchers = new Set<() => void>();

  const refs = (): VcsRef[] => [
    ...names.map((name) => ({
      name,
      current: name === current,
      isDefault: name === 'main',
      worktreePath: name === 'fix/names' ? '/worktrees/fix-names' : null,
    })),
    { name: 'origin/main', isRemote: true, remoteName: 'origin', current: false, isDefault: false, worktreePath: null },
  ];
  const local = (): VcsStatusLocalResult => ({
    isRepo: true,
    hasPrimaryRemote: true,
    isDefaultRef: current === 'main',
    refName: current,
    headSha: SHA,
    hasWorkingTreeChanges: true,
    workingTree: {
      files: changed.map(({ path, additions, deletions }) => ({ path, insertions: additions, deletions })),
      insertions: sum('additions'),
      deletions: sum('deletions'),
    },
  });
  const remote = (): VcsStatusRemoteResult => ({
    hasUpstream: true,
    aheadCount: 1,
    behindCount: 0,
    pr: null,
  });

  const reply = <A>(tag: string, answer: (input: A) => unknown) =>
    host.setRpcHandler(tag, ({ socket, request }) =>
      Effect.sync(() => socket.sendExitSuccess(request.id, answer(request.payload as A))),
    );
  /** Sends the value now and after each change of the branch, until the client leaves. */
  const follow = (tag: string, value: () => unknown) =>
    host.setRpcHandler(tag, ({ socket, request, interrupted }) => {
      const send = () => socket.sendChunk(request.id, [value()]);
      return Effect.sync(() => {
        watchers.add(send);
        send();
      }).pipe(Effect.andThen(Deferred.await(interrupted)), Effect.ensuring(Effect.sync(() => watchers.delete(send))));
    });
  const checkOut = (name: string) => {
    current = name;
    for (const send of watchers) send();
  };

  follow(WS_METHODS.subscribeVcsStatus, () => ({ _tag: 'snapshot', local: local(), remote: remote() }));
  follow(WS_METHODS.subscribeVcsBranch, () => ({ refName: current, isRepo: true }));
  reply(WS_METHODS.vcsRefreshBranch, () => ({ refName: current, isRepo: true }));
  reply<{ omitResult?: boolean }>(WS_METHODS.vcsRefreshStatus, ({ omitResult }) =>
    omitResult ? { omitted: true } : { ...local(), ...remote() },
  );
  reply<{ query?: string; refKind?: 'all' | 'local' | 'remote'; cursor?: number; limit?: number }>(
    WS_METHODS.vcsListRefs,
    ({ query = '', refKind = 'all', cursor = 0, limit = 100 }) => {
      const found = refs().filter(
        (ref) =>
          (refKind === 'all' || (refKind === 'remote') === (ref.isRemote === true)) &&
          ref.name.toLowerCase().includes(query.toLowerCase()),
      );
      const end = cursor + limit;
      return {
        refs: found.slice(cursor, end),
        isRepo: true,
        hasPrimaryRemote: true,
        nextCursor: end < found.length ? end : null,
        totalCount: found.length,
      };
    },
  );
  reply<{ refName: string; switchRef?: boolean }>(WS_METHODS.vcsCreateRef, ({ refName, switchRef }) => {
    if (!names.includes(refName)) names.push(refName);
    if (switchRef) checkOut(refName);
    return { refName };
  });
  reply<{ refName: string }>(WS_METHODS.vcsSwitchRef, ({ refName }) => {
    checkOut(refName);
    return { refName };
  });
  reply<{ refName: string; newRefName?: string }>(WS_METHODS.vcsCreateWorktree, ({ refName, newRefName = refName }) => {
    if (!names.includes(newRefName)) names.push(newRefName);
    return { worktree: { path: `/worktrees/${newRefName.replaceAll('/', '-')}`, refName: newRefName } };
  });
  reply(WS_METHODS.reviewGetBranchCommits, () => ({ commits: [], truncated: false }));
  reply<ReviewDiffPreviewInput>(WS_METHODS.reviewGetDiffPreview, ({ cwd, metadataOnly, file, files, sourceKind }) => {
    const wanted = files ?? (file ? [file] : null);
    const source = (kind: ReviewDiffPreviewSource['kind'], changes: typeof CHANGES, id: string = kind) => ({
      id,
      kind,
      title: kind === 'working-tree' ? 'Uncommitted' : 'Changes vs main',
      baseRef: kind === 'working-tree' ? 'HEAD' : 'main',
      headRef: current,
      ...(kind === 'branch-range' ? { mergeBase: SHA } : {}),
      diff: metadataOnly ? '' : changes.map(({ patch }) => patch).join(''),
      diffHash: `made-up-${id}-${changes.length}`,
      truncated: false,
      ...(metadataOnly ? { patchesDeferred: true } : {}),
      files: changes.map(({ patch: _, ...stat }) => ({ ...stat, previousPath: null })),
    });
    const sources = wanted
      ? wanted.flatMap(({ path, sourceKind: kind = 'working-tree' }) => {
          const changes = changed.filter((change) => change.path === path);
          return changes.length > 0 ? [source(kind, changes, files ? path : kind)] : [];
        })
      : [
          ...(sourceKind === 'branch-range' ? [] : [source('working-tree', changed)]),
          // As the real server: from the common commit with main to the files on the disk, committed or not.
          ...(sourceKind === 'working-tree' ? [] : [source('branch-range', changed)]),
        ];
    return { cwd, generatedAt: '2026-12-26T00:00:00.000Z', sources };
  });
  return {
    /** Adds the long file to the changes. */
    addLongChange: () => {
      if (changed === CHANGES) changed = [...CHANGES, longChange()];
      for (const send of watchers) send();
    },
  };
}
