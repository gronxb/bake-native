import assert from 'node:assert/strict'; import { exceptionsOn, ownersOf, parseTop } from './lib.mjs';
const theirs = ownersOf('# c\n\nMade Up Helper # a program of the owner\n');
const top = (...rows) => `Processes: 1\nCPU usage: 1% user, 9% sys, 90.0% idle\n${rows.map(([p, c, n]) => `${p}  ${c} ${n}  `).join('\n')}\n`;
const list = exceptionsOn('Mac mini', theirs), got = parseTop(top([1, 55.0, 'Made Up Helper'], [2, 99.1, 'dasd'], [3, 30.0, 'node'], [4, 25.0, 'Made Up Helper 2']), 9, list);
assert.equal(got.named, 'T3 Code 0 %, dasd 99 %, a program of the owner 55 %'); assert.deepEqual(got.busy.map((b) => b.name), ['node', 'Made Up Helper 2']);
assert.deepEqual(parseTop(top([1, 55.0, 'Made Up Helper']), 9, exceptionsOn('Mac mini', [])).busy.length, 1, 'without the file it is busy');
assert.equal(exceptionsOn('PC', theirs).length, 1);
for (const bad of ['Made Up Helper', 'Made Up Helper # made up thing']) assert.throws(() => ownersOf(bad), (e) => !e.message.includes('Made'));
console.log('lib: ok');
