import { expect, test } from 'vitest';
// @ts-expect-error: a plain script without types
import { judge, parse, read } from './rotate.mjs';

const xml = (rotation: number, ...nodes: string[]) => `<hierarchy rotation="${rotation}">${nodes.join('')}</hierarchy>`;
const node = (text: string, bounds = '[0,0][10,10]') =>
  `<node index="0" text="${text}" content-desc="" bounds="${bounds}" />`;

function run(change: (line: string) => string = (line) => line) {
  const rows: string[] = [];
  const add = (page: string, portrait: string, landscape: string) => {
    for (const turn of [0, 1, 0, 3, 0]) rows.push(`${page} | ${turn} | ${turn ? landscape : portrait}`);
  };
  add('header-viewport', 'winH=700 pageH=700 match=yes', 'winH=- pageH=- match=-');
  for (const window of ['', ':fitted']) {
    add(`visual-viewport${window}`, 'size=411x800 kb=0', 'size=890x360 kb=0');
    add(`visual-viewport${window}+keyboard`, 'size=411x500 kb=300', 'size=890x160 kb=200');
  }
  add('offset-card', 'place=80,700,500,790 measured=same', 'place=80,500,500,590 measured=same');
  return parse(rows.map(change).join('\n'));
}
const status = (base: unknown, head: unknown) => judge(base, head).status;

test('two apps that say the same and are right pass', () => {
  expect(status(run(), run())).toBe(0);
});

test('a size that does not come back, a wrong place and a page that kept its width fail, also when the base has it', () => {
  let seen = 0;
  const stale = () =>
    run((line) => (line.startsWith('visual-viewport | 0') && ++seen % 3 === 0 ? line.replace('800', '776') : line));
  expect(status(run(), stale())).toBe(1);
  const off = run((line) =>
    line.replace('| 1 | place=80,500,500,590 measured=same', '| 1 | place=80,500,500,590 measured=48.0px-off'),
  );
  expect(status(off, off)).toBe(1);
  const narrow = run((line) =>
    line.startsWith('visual-viewport:fitted |') ? line.replace('890x360', '411x800') : line,
  );
  expect(status(narrow, narrow)).toBe(1);
  const mismatch = run((line) => line.replace('match=yes', 'match=no'));
  expect(status(mismatch, mismatch)).toBe(1);
});

test('one different reading fails, although each app is right by itself', () => {
  expect(
    status(
      run(),
      run((line) => line.replace('890x360', '890x336')),
    ),
  ).toBe(1);
});

test('a keyboard the system closes on a turn is no fault', () => {
  let turned = false;
  const closes = () => {
    turned = false;
    return run((line) => {
      if (!line.startsWith('visual-viewport+keyboard')) return line;
      if (line.includes('| 1 |')) turned = true;
      return turned ? line.replace('411x500 kb=300', '411x800 kb=0').replace('890x160 kb=200', '890x360 kb=0') : line;
    });
  };
  expect(status(closes(), closes())).toBe(0);
});

test('a missing, unread or unsettled value cannot answer', () => {
  const missing = run((line) => (line.startsWith('offset-card') ? '' : line));
  expect(status(missing, missing)).toBe(2);
  const unread = run((line) => line.replace('winH=700', 'winH=-'));
  expect(status(unread, unread)).toBe(2);
  const moving = run((line) => line.replace('| size=411x800', '| unsettled size=411x800'));
  expect(status(moving, moving)).not.toBe(0);
});

test('a dump is read only in the asked rotation, and the card within one pixel', () => {
  const page = [node('vv size: 411x800'), node('vv kb: 0')];
  expect(read(xml(1, ...page), 'visual-viewport', 0, 420)).toBe('');
  expect(read(xml(0, ...page), 'visual-viewport', 0, 420)).toBe('size=411x800 kb=0');
  const card = (y: number) =>
    read(
      xml(0, node('Measure card target', '[80,200][400,272]'), node(`CardMeasure 40.00,${y},160.00,36.00`)),
      'offset-card',
      0,
      320,
    );
  expect(card(100)).toContain('measured=same');
  expect(card(100.4)).toContain('measured=same');
  expect(card(101)).toContain('2.0px-off');
});
