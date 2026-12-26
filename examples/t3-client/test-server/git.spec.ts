// What the pages about Git ask for. The answers are checked with the schemas of the client.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VcsListRefsResult, VcsRefreshStatusResponse, VcsStatusStreamEvent } from '@t3tools/contracts/git';
import { ReviewDiffPreviewResult } from '@t3tools/contracts/review';
import { WS_METHODS } from '@t3tools/contracts/rpc';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Schema from 'effect/Schema';
import { serveGit } from './git.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

type Handler = NonNullable<Parameters<FakeHost['setRpcHandler']>[1]>;

function connect() {
  const handlers = new Map<string, Handler>();
  const git = serveGit({
    setRpcHandler: (name: string, given: Handler) => handlers.set(name, given),
  } as unknown as FakeHost);
  const call = (tag: string, payload: object) => {
    const answers: any[] = [];
    const socket = {
      sendExitSuccess: (_id: string, value: unknown) => answers.push(value),
      sendChunk: (_id: string, values: unknown[]) => answers.push(...values),
    };
    const interrupted = Deferred.makeUnsafe<void>();
    const request = { id: '1', payload: { cwd: '/shop', ...payload } };
    const work = handlers.get(tag)!({ socket, request, interrupted } as unknown as Parameters<Handler>[0]);
    const fiber = Effect.runFork(work as Effect.Effect<unknown>);
    const leave = async () => {
      Effect.runSync(Deferred.succeed(interrupted, undefined));
      await Effect.runPromise(Fiber.await(fiber));
    };
    return { answers, leave };
  };
  return { call, git, ask: (tag: string, payload: object = {}) => call(tag, payload).answers[0] };
}

const branches = (answer: unknown) =>
  Schema.decodeUnknownSync(VcsListRefsResult)(answer).refs.map(({ name, current }) => (current ? `${name}*` : name));

test('lists local branches, finds one by a part of its name, and gives them page by page', () => {
  const { ask } = connect();
  assert.deepEqual(branches(ask(WS_METHODS.vcsListRefs, { refKind: 'local' })), [
    'main*',
    'feature/cache',
    'fix/names',
  ]);
  assert.deepEqual(branches(ask(WS_METHODS.vcsListRefs, { query: 'CACHE' })), ['feature/cache']);
  const page = ask(WS_METHODS.vcsListRefs, { limit: 3 });
  assert.equal(page.nextCursor, 3);
  assert.deepEqual(branches(ask(WS_METHODS.vcsListRefs, { limit: 3, cursor: 3 })), ['origin/main']);
});

test('a new branch reaches everyone who follows the status, until they leave', async () => {
  const { call, ask } = connect();
  const status = call(WS_METHODS.subscribeVcsStatus, {});
  const names = () =>
    status.answers.map((event) => {
      const seen = Schema.decodeUnknownSync(VcsStatusStreamEvent)(event);
      return seen._tag === 'snapshot' ? seen.local.refName : null;
    });
  ask(WS_METHODS.vcsCreateRef, { refName: 'new', switchRef: true });
  assert.deepEqual(names(), ['main', 'new']);
  await status.leave();
  ask(WS_METHODS.vcsSwitchRef, { refName: 'main' });
  assert.equal(names().length, 2);
  assert.equal(branches(ask(WS_METHODS.vcsListRefs, { refKind: 'local' })).join(), 'main*,feature/cache,fix/names,new');
});

test('gives the changes as a list first and the patch of one file after', () => {
  const { ask } = connect();
  const preview = (input: object) =>
    Schema.decodeUnknownSync(Schema.toCodecJson(ReviewDiffPreviewResult))(ask(WS_METHODS.reviewGetDiffPreview, input))
      .sources;
  const [list] = preview({ metadataOnly: true, sourceKind: 'working-tree' });
  assert.equal(list!.diff, '');
  assert.equal(list!.files!.length, 3);
  const file = { path: 'src/products/names.ts', previousPath: null, sourceKind: 'working-tree' };
  assert.match(preview({ file })[0]!.diff, /한국어/);
  assert.equal(preview({ files: [file] })[0]!.files!.length, 1);
  // What is not committed is a change of the branch too.
  assert.equal(preview({ metadataOnly: true, sourceKind: 'branch-range' })[0]!.files!.length, 3);
  const [ofBranch] = preview({ file: { ...file, sourceKind: 'branch-range' } });
  assert.equal(ofBranch!.kind, 'branch-range');
  assert.match(ofBranch!.diff, /한국어/);
  Schema.decodeUnknownSync(VcsRefreshStatusResponse)(ask(WS_METHODS.vcsRefreshStatus));
});

test('adds a long file to the changes when a tester asks for it', () => {
  const { ask, git } = connect();
  git.addLongChange();
  git.addLongChange();
  const { sources } = ask(WS_METHODS.reviewGetDiffPreview, { sourceKind: 'working-tree' });
  assert.equal(sources[0]!.files!.length, 4);
  assert.equal(sources[0]!.diff.match(/^\+export const PRODUCT_/gm)!.length, 599);
});
