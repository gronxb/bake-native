import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { writeEntry } from '../src/write-entry.ts';

for (const content of ['export default "안녕";', Buffer.from([0, 255, 128])]) {
  test(`a competing build can publish identical ${typeof content === 'string' ? 'source' : 'bytes'} first`, ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), 'entry-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'web-entry.js');
    writeFileSync(file + '.other.tmp', 'other');
    const expected = typeof content === 'string' ? Buffer.from(content) : content;
    writeEntry(file, content, (from, to) => {
      assert.deepEqual(readFileSync(from), expected);
      assert.equal(to, file);
      writeEntry(file, content);
      assert.deepEqual(readFileSync(from), expected);
      throw Object.assign(new Error('rename denied'), { code: 'EPERM' });
    });
    assert.deepEqual(readFileSync(file), expected);
    assert.deepEqual(readdirSync(dir).sort(), ['web-entry.js', 'web-entry.js.other.tmp']);
    assert.equal(readFileSync(file + '.other.tmp', 'utf8'), 'other');
  });
}

for (const winner of ['missing', 'different']) {
  test(`a ${winner} destination preserves the rename error and leaves no temporary file`, ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'entry-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'web-entry.js');
    const denied = Object.assign(new Error('rename denied'), { code: 'EPERM' });
    assert.throws(
      () =>
        writeEntry(file, 'ours', () => {
          if (winner === 'different') writeFileSync(file, 'theirs');
          throw denied;
        }),
      (error) => error === denied,
    );
    assert.deepEqual(readdirSync(dir), winner === 'different' ? ['web-entry.js'] : []);
    if (winner === 'different') assert.equal(readFileSync(file, 'utf8'), 'theirs');
  });
}

for (const winner of ['same', 'different', 'missing']) {
  test(`cleanup failure cannot change the publication result when the destination is ${winner}`, ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), 'entry-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'web-entry.js');
    const denied = Object.assign(new Error('rename denied'), { code: 'EACCES' });
    let replaced = '';
    const publish = () =>
      writeEntry(file, 'ours', (from) => {
        if (winner !== 'missing') writeFileSync(file, winner === 'same' ? 'ours' : 'theirs');
        // Replace the staging file with a directory. Cleanup must fail without removing its contents.
        rmSync(from);
        mkdirSync(from);
        replaced = join(from, 'other');
        writeFileSync(replaced, 'keep');
        throw denied;
      });
    if (winner === 'same') publish();
    else assert.throws(publish, (error) => error === denied);
    assert.equal(readFileSync(replaced, 'utf8'), 'keep');
  });
}
