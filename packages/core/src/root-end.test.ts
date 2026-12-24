import { expect, test } from 'vitest';
import { createRootEnd } from './root-end.js';
import { createMockHost } from './signal/mock-host.js';
import { createSignalSession } from './signal/signal-driver.js';

const turn = () => new Promise((next) => setTimeout(next, 0));

test('what a cleanup still changes is not committed, and its module call goes out', async () => {
  const bn: any = createMockHost();
  let commits = 0;
  const { commit } = bn;
  bn.commit = () => {
    commits++;
    return commit();
  };
  const calls: string[] = [];
  bn.invokeModule = (module: string, method: string) => calls.push(`${module}.${method}`);
  const session: any = createSignalSession(bn);
  const errors: unknown[] = [];
  const end = createRootEnd((error: unknown) => errors.push(error), bn);
  end.add({
    dispose() {
      // A write through a ref asks for a commit in a microtask, `flushSync` commits at once.
      session.scheduleDirectCommit();
      session.commitDirect();
      bn.commit();
      bn.invokeModule('FileSystem', 'writeAsString');
    },
  });

  session.commitDirect();
  expect(commits).toBe(1);
  end.end();
  await turn();
  expect(commits).toBe(1);
  expect(errors).toEqual([]);
  expect(calls).toEqual(['FileSystem.writeAsString']);
});

test('once the end has begun an error goes to the console, not to the error overlay of the page', () => {
  const shown: string[] = [];
  const end = createRootEnd((error: Error) => void shown.push(error.message));
  end.add({ dispose: () => end.report!(new Error('a cleanup')) });
  end.add({
    dispose() {
      throw new Error('a root');
    },
  });
  const later: (() => void)[] = [];
  const { queueMicrotask } = globalThis;
  globalThis.queueMicrotask = (work) => void later.push(work);
  try {
    end.report!(new Error('before'));
    end.end();
  } finally {
    globalThis.queueMicrotask = queueMicrotask;
  }
  expect(shown).toEqual(['before']);
  expect(later).toHaveLength(2);
  expect(later[0]).toThrow('a root');
  expect(later[1]).toThrow('a cleanup');
});

test('a release build has no reporter to give to its roots', () => {
  expect(createRootEnd().report).toBeUndefined();
});

test('without a reporter the error of a root is thrown later, and the other roots end', async () => {
  const ended: string[] = [];
  const end = createRootEnd();
  end.add({ dispose: () => ended.push('first') });
  end.add({
    dispose() {
      ended.push('second');
      throw new Error('of the second');
    },
  });
  const later: (() => void)[] = [];
  const { queueMicrotask } = globalThis;
  globalThis.queueMicrotask = (work) => void later.push(work);
  try {
    expect(() => end.end()).not.toThrow();
  } finally {
    globalThis.queueMicrotask = queueMicrotask;
  }
  expect(ended).toEqual(['second', 'first']);
  expect(later).toHaveLength(1);
  expect(later[0]).toThrow('of the second');
});
