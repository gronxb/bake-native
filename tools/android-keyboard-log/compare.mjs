// node compare.mjs [folder]   old against new: order, states and values of every event but `move`; of `move` only its last values.
import fs from 'node:fs';
const dir = process.argv[2] ?? 'build/android-keyboard';
let bad = 0;
for (const name of ['modal', 'sheet']) {
  const parts = (label) => {
    const out = {};
    let key = '';
    for (const line of fs.readFileSync(`${dir}/${label}-${name}.txt`, 'utf8').split(/\r?\n/).filter(Boolean))
      if (line.startsWith('== ')) out[(key = line.slice(3))] = [];
      else out[key].push(line);
    return out;
  };
  const [old, now] = [parts('old'), parts('new')];
  // A run of moves counts as one, by its last line.
  const fold = (events) => events.filter((e, i) => !e.startsWith('move') || !events[i + 1]?.startsWith('move'));
  const keys = new Set([...Object.keys(old), ...Object.keys(now)]);
  if (keys.size !== 6) (bad++, console.log(`DIFF ${name}: ${keys.size} of 6 parts`));
  for (const key of keys) {
    const [a, b] = [fold(old[key] ?? []), fold(now[key] ?? [])];
    const same = a.length > 0 && a.join('\n') === b.join('\n');
    if (!same) bad++;
    const moves = (l) => (l ?? []).filter((e) => e.startsWith('move')).length;
    console.log(`${same ? 'same' : 'DIFF'} ${name}, ${key}: ${a.length} events, moves ${moves(old[key])} / ${moves(now[key])}`);
    if (!same) console.log(`  old\n    ${a.join('\n    ')}\n  new\n    ${b.join('\n    ')}`);
  }
}
process.exit(bad ? 1 : 0);
