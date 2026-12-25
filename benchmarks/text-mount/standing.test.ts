// A made-up service. The names of the real ones stand in no branch.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { besideLine, look, marksOf, newSince } from './beside.mjs';
import { servicesOf, startsLine } from './standing.mjs';

const services = servicesOf('# made up\n/opt/watch-devices watch$ # service 1\n');
const line = (pid: number, ppid: number, args: string) =>
  `${pid} ${ppid} me Fri Dec 25 19:00:0${pid % 10} 2026 ${args}`;
const standing = line(20, 1, '/opt/watch-devices watch');
/** What a look finds when `more` started since the one before it. */
const found = (more: string[], by = services, names = () => '1 0 /sbin/launchd\n 30 1 /bin/zsh\n') => {
  const at = (started: string[]) =>
    look({
      lanes: [],
      patterns: [],
      services: by,
      names,
      user: 'me',
      self: 50,
      ps: () => [line(1, 0, '/sbin/launchd'), line(50, 1, 'node row'), standing, ...started].join('\n'),
    });
  return newSince(at([]), at(more));
};
const SIM = '/Library/X/simctl list devices';

test('a start of a standing service is counted and marks nothing', () => {
  // A start of a standing service: listed, and no mark.
  const start = found([line(7, 20, SIM), line(8, 20, '/Library/X/devicectl list')]);
  assert.deepEqual(start, [
    { process: 'simctl', at: '19:00:07', listed: false, service: 'service 1' },
    { process: 'devicectl', at: '19:00:08', listed: false, service: 'service 1' },
  ]);
  assert.deepEqual(marksOf([[], start, []]), { pairs: [], load: false, unknown: false });
  assert.equal(
    besideLine(start),
    'nothing of ours was seen beside it; starts of standing services: simctl 1, devicectl 1',
  );

  // What the services were really seen to ask.
  for (const asks of ['simctl --set testing list devices', 'simctl list', 'devicectl device info lockState --device x'])
    assert.equal(found([line(7, 20, `/Library/X/${asks}`)])[0].service, 'service 1', asks);

  // Unknown parent, a lane, or not proved: it marks its pair and the next one, as always.
  const zsh = line(30, 1, 'zsh');
  for (const [why, more, by] of <[string, string[], []?][]>[
    ['the parent is gone', [line(7, 99, SIM)]],
    ['a lane', [zsh, line(7, 30, SIM)]],
    ['a copy of the service that a lane started', [zsh, line(21, 30, '/opt/watch-devices watch'), line(7, 21, SIM)]],
    ['the program of the service with other arguments', [line(21, 1, '/opt/watch-devices clean'), line(7, 21, SIM)]],
    ['another program of the service', [line(7, 20, '/usr/local/bin/other')]],
    ...['boot x', 'install x a.app', 'launch x a.b', 'shutdown all', '--set testing boot x', 'listen', ''].map(
      (acts): [string, string[]] => [`it acts: simctl ${acts}`, [line(7, 20, `/Library/X/simctl ${acts}`.trim())]],
    ),
    ...['device install app', 'device process launch', 'device reboot'].map((acts): [string, string[]] => [
      `it acts: devicectl ${acts}`,
      [line(7, 20, `/Library/X/devicectl ${acts}`)],
    ]),
    ['no list on this machine', [line(7, 20, SIM)], []],
  ]) {
    const seen = found(more, by).filter(({ process }) => /simctl|devicectl|other/.test(process));
    assert.equal(seen.length, 1, why);
    assert.equal(seen[0].service, undefined, why);
    assert.deepEqual(marksOf([[], seen, [], []]).pairs, [2, 3], why);
  }
  // A lane beside such a start marks the pair, and load stays load.
  assert.deepEqual(marksOf([[...start, { lane: 'x', at: '' }], []]).pairs, [1]);
  assert.equal(marksOf([[{ ...start[0], load: true }]]).load, true);
  assert.deepEqual(marksOf([[{ ...start[0], load: true }]]).pairs, [1]);

  // How many fell in each side: 6 to 4 is 1.5 times, 7 to 4 is more. Below 10 in all it is only said.
  const looks = (base: number, head: number) => [
    ...Array(base).fill(['base', start.slice(0, 1)]),
    ...Array(head).fill(['head', start.slice(0, 1)]),
    ['head', []],
  ];
  const said = (base: number, head: number) => startsLine(looks(base, head), ['base', 'head']);
  assert.equal(said(6, 4), 'starts of standing services, no marks: base 6, head 4');
  assert.equal(said(4, 7), 'starts of standing services, no marks: base 4, head 7. UNEVEN, to Audit with the verdict');
  assert.equal(said(9, 0), 'starts of standing services, no marks: base 9, head 0');
  assert.match(said(0, 10), /UNEVEN/);
  assert.equal(said(0, 0), 'starts of standing services, no marks: base 0, head 0');

  // A mark says which program started it. A named exception and a known program do not need it.
  assert.deepEqual(found([zsh, line(7, 30, SIM)]).find((one) => one.process === 'simctl')?.parents, ['zsh', 'launchd']);
  assert.deepEqual(found([line(7, 99, SIM)])[0].parents, ['gone (99)']);
  assert.equal('parents' in start[0], false);
  const never = () => {
    throw new Error('nobody asks for the names');
  };
  assert.equal(found([line(7, 20, SIM)], services, never).length, 1);
  // What is printed never has it: the program can be one of the owner's.
  assert.doesNotMatch(besideLine(found([line(31, 1, '/opt/secret'), line(7, 31, SIM)], services, () => '1 0 launchd\n31 1 /opt/secret').slice(1)), /secret/);
});
