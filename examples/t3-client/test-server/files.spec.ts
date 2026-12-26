// What the pages with files ask for.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectListEntriesResult, ProjectReadFileError, ProjectReadFileResult } from '@t3tools/contracts/project';
import { WS_METHODS } from '@t3tools/contracts/rpc';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { serveFiles } from './files.ts';
import type { FakeHost } from '../vendor/t3code/packages/client-runtime/testkit/FakeHost.ts';

type Handler = NonNullable<Parameters<FakeHost['setRpcHandler']>[1]>;

function ask(tag: string, payload: object): any {
  const handlers = new Map<string, Handler>();
  serveFiles({ setRpcHandler: (name: string, given: Handler) => handlers.set(name, given) } as unknown as FakeHost);
  let answer: unknown;
  const socket = {
    sendExitSuccess: (_id: string, value: unknown) => (answer = value),
    sendExitFail: (_id: string, error: unknown) => (answer = error),
  };
  const request = { id: '1', payload: { cwd: '/shop', ...payload } };
  Effect.runSync(
    handlers.get(tag)!({ socket, request } as unknown as Parameters<Handler>[0]) as Effect.Effect<unknown>,
  );
  return answer;
}

test('lists one folder at a time and finds a file by a part of its path', () => {
  const paths = (answer: any) =>
    Schema.decodeUnknownSync(ProjectListEntriesResult)(answer).entries.map(({ path }) => path);
  assert.deepEqual(paths(ask(WS_METHODS.projectsListEntries, { directoryPath: '' })), [
    'README.md',
    'package.json',
    'src',
  ]);
  assert.deepEqual(paths(ask(WS_METHODS.projectsListEntries, { directoryPath: 'src' })), [
    'src/products',
    'src/server.ts',
  ]);
  assert.deepEqual(paths(ask(WS_METHODS.projectsSearchEntries, { query: 'CACHE', limit: 200 })), [
    'src/products/cache.ts',
  ]);
});

test('reads a file, and gives a reason for one that is not there', () => {
  const read = (relativePath: string, more = {}) => ask(WS_METHODS.projectsReadFile, { relativePath, ...more });
  assert.match(Schema.decodeUnknownSync(ProjectReadFileResult)(read('src/products/list.ts')).contents, /한국어/);
  assert.equal(read('none.txt', { allowMissing: true }).exists, false);
  assert.equal(
    Schema.decodeUnknownSync(Schema.toCodecJson(ProjectReadFileError))(read('none.txt'))._tag,
    'ProjectReadFileError',
  );
});
