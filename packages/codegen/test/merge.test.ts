import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  diffLines,
  diffStat,
  hasConflictMarkers,
  lcsPairs,
  merge3,
  splitLines,
  unifiedDiff,
} from '../src/merge.ts';

describe('merge utilities', () => {
  test('splitLines normalizes CRLF and strips trailing newline', () => {
    assert.deepEqual(splitLines(''), []);
    assert.deepEqual(splitLines(null), []);
    assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b']);
    assert.deepEqual(splitLines('a\nb'), ['a', 'b']);
  });

  test('lcsPairs, diffLines, and diffStat align common lines', () => {
    const pairs = lcsPairs(['a', 'b', 'c'], ['a', 'x', 'c']);
    assert.deepEqual(pairs, [
      [0, 0],
      [2, 2],
    ]);
    assert.deepEqual(diffLines(['a', 'b', 'c'], ['a', 'x', 'c']), [
      { op: ' ', line: 'a' },
      { op: '-', line: 'b' },
      { op: '+', line: 'x' },
      { op: ' ', line: 'c' },
    ]);
    assert.deepEqual(diffStat('a\nb\nc\n', 'a\nx\ny\nc\n'), { added: 2, removed: 1 });
  });

  test('unifiedDiff returns empty string for identical text and emits hunks on change', () => {
    assert.equal(unifiedDiff('one\ntwo\n', 'one\r\ntwo\r\n'), '');
    const patch = unifiedDiff('a\nb\nc\n', 'a\nB\nc\n', { from: 'a/f', to: 'b/f' });
    assert.match(patch, /^--- a\/f\n\+\+\+ b\/f\n@@ -1,3 \+1,3 @@\n a\n-b\n\+B\n c\n$/);
    const added = unifiedDiff(null, 'hello\n', { to: 'b/new' });
    assert.match(added, /^--- \/dev\/null\n\+\+\+ b\/new\n@@ -0,0 \+1,1 @@\n\+hello\n$/);
  });

  test('merge3 merges non-overlapping edits cleanly and marks conflicts', () => {
    const base = 'line1\nline2\nline3\n';
    const ours = 'LINE1\nline2\nline3\n';
    const theirs = 'line1\nline2\nLINE3\n';
    const clean = merge3(base, ours, theirs);
    assert.equal(clean.conflicts, 0);
    assert.equal(clean.text, 'LINE1\nline2\nLINE3\n');
    assert.equal(hasConflictMarkers(clean.text), false);

    // Same edit on both sides produces no conflict
    const identical = merge3(base, 'same\nline2\nline3\n', 'same\nline2\nline3\n');
    assert.equal(identical.conflicts, 0);
    assert.equal(identical.text, 'same\nline2\nline3\n');

    // Divergent edit on same region produces conflict markers
    const conflict = merge3(base, 'ours\nline2\nline3\n', 'theirs\nline2\nline3\n', {
      ours: 'local',
      base: '1.0.0',
      theirs: '1.1.0',
    });
    assert.equal(conflict.conflicts, 1);
    assert.equal(hasConflictMarkers(conflict.text), true);
    assert.match(conflict.text, /<<<<<<< local\nours\n\|\|\|\|\|\|\| 1\.0\.0\nline1\n=======\ntheirs\n>>>>>>> 1\.1\.0/);
  });
});
