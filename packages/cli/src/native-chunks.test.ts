import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { test } from 'vitest';
import { LAZY_CHUNK_RUNTIME } from './native-chunks.ts';

type Factory = (require: (id: string) => any, module: { exports: any }, exports: any) => void;

/** The loader with these chunks in its bundle, and how often it read each of them. */
function loader(chunks: Record<string, Factory>) {
  const reads: string[] = [];
  const scope: any = {};
  scope.globalThis = scope;
  scope.__bn = {
    evalChunk(path: string) {
      const id = /^chunks\/(.+)-h\.hbc$/.exec(path)![1];
      reads.push(id);
      if (chunks[id]) scope.__bnChunk.d(id, chunks[id]);
    },
  };
  runInNewContext(LAZY_CHUNK_RUNTIME, scope);
  scope.__bnChunk.m = Object.fromEntries(Object.keys(chunks).map((id) => [id, 'h']));
  return { load: scope.__bnChunk.r as (id: string) => any, reads };
}

const thrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return { error };
  }
  return null;
};

// ECMAScript, Evaluate() of a module: one that threw keeps its error, and each later import() gets the same one.
test('a chunk that threw gives the same error each time, and runs once', () => {
  const error = new Error('no database');
  let runs = 0;
  const { load, reads } = loader({
    screen: (_require, _module, exports) => {
      exports.early = 1;
      runs++;
      throw error;
    },
  });
  for (let i = 0; i < 3; i++) assert.equal(thrown(() => load('screen'))?.error, error);
  assert.equal(runs, 1);
  assert.deepEqual(reads, ['screen']);
});

test('a value that is not an Error is kept too', () => {
  const { load } = loader({
    screen: () => {
      throw undefined;
    },
  });
  for (let i = 0; i < 2; i++) assert.deepEqual(thrown(() => load('screen')), { error: undefined });
});

test('what imports a chunk that threw fails with its error, and other chunks still load', () => {
  const error = new Error('no database');
  const { load } = loader({
    base: () => {
      throw error;
    },
    screen: (require, _module, exports) => {
      exports.base = require('base');
    },
    other: (_require, _module, exports) => {
      exports.ok = true;
    },
  });
  for (const id of ['screen', 'base', 'screen']) assert.equal(thrown(() => load(id))?.error, error);
  assert.equal(load('other').ok, true);
});

test('chunks that import each other see what is there so far', () => {
  const { load } = loader({
    a: (require, _module, exports) => {
      exports.name = 'a';
      exports.fromB = require('b').seen;
    },
    b: (require, _module, exports) => {
      exports.seen = require('a').name;
    },
  });
  assert.equal(load('a').fromB, 'a');
  assert.equal(load('a'), load('a'));
});
