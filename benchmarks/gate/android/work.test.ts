import { expect, test } from 'vitest';
import { useCoins } from './frames.mjs';
import { complete, differences, look, mounted, views } from './work.mjs';

useCoins(Array.from({ length: 5000 }, (_, i) => ({ ticker: `Q${i}` })));
const ROW = 168;
const TOP = 300;
const HEIGHT = 2000;
const END = 5000 * ROW - HEIGHT;
const ID = 'com.bakenative.examples.brownfield';

const line = (depth: number, box: number[], flag = 'V') =>
  `${' '.repeat(depth)}a.b${depth}{1f2e ${flag}.E...... ........ ${box[0]},${box[1]}-${box[2]},${box[3]}}`;
const page = (at: number, row = ROW, extra = 0) => {
  const first = Math.floor(at / row);
  const count = Math.ceil(HEIGHT / row) + 1 + extra;
  const rows = Array.from({ length: count }, (_, i) => [
    line(6, [0, (first + i) * row - at, 1080, (first + i + 1) * row - at]),
    line(8, [40, 10, 200, 60]),
    line(8, [40, 70, 200, 120], 'G'),
  ]);
  return [
    'ACTIVITY x',
    '  View Hierarchy:',
    '    DecorView@1f[ExampleActivity]',
    line(4, [0, TOP, 1080, TOP + HEIGHT]),
    ...rows.flat(),
    '  Looper (main):',
    line(9, [0, 0, 1, 1]),
  ].join('\n');
};

test('counts the rows of the list and all views in them', () => {
  expect(mounted(views(page(0)))).toEqual({
    rows: 13,
    shown: 13,
    views: 39,
    width: 1080,
    height: 2000,
    rowHeights: [168],
  });
  expect(mounted(views(page(5000, ROW, 4))).rows).toBe(17);
  expect(() => views('nothing')).toThrow('no view hierarchy');
  expect(() => mounted(views('View Hierarchy:\n' + line(4, [0, 0, 9, 9])))).toThrow('0 views look like the list');
});

test('a tree with fewer rows than the page shows, or none, is not read', () => {
  const at = (scroll: number) => views(page(scroll));
  // 11 whole rows, and the twelfth is cut off.
  for (const read of [11, 12]) expect(() => complete(at(0), read)).not.toThrow();
  for (const read of [0, 10, 13]) expect(() => complete(at(0), read)).toThrow(`screen reader: ${read} rows were read`);
  expect(() => complete(at(100), 10)).toThrow('11 whole rows and 13');
  // A list that begins 100 px above its window and ends below it: rows 1 to 5 are whole, 0 and 6 are cut off.
  const cut = views(
    [
      'View Hierarchy:',
      line(2, [0, 50, 1080, 1050]),
      line(3, [0, -100, 1080, 1900]),
      page(0).split('\n').slice(4, -2).join('\n'),
    ].join('\n'),
  );
  for (const read of [5, 6, 7]) expect(() => complete(cut, read)).not.toThrow();
  for (const read of [4, 8]) expect(() => complete(cut, read)).toThrow('5 whole rows and 7');
});

/** A phone that drags without momentum and swipes far. */
function phone({ row = ROW, extra = 0, stuck = false, old = false, coast = 3000, lost = 0 } = {}) {
  let at = 0;
  const go = (by: number) => (at = stuck ? at : Math.min(Math.max(0, at + by), 5000 * row - HEIGHT));
  const shell = (command: string) => {
    if (command.includes('uiautomator')) {
      const rows = Array.from({ length: Math.ceil(HEIGHT / row) + 1 }, (_, i) => Math.floor(at / row) + i).filter(
        (n) => n < 5000 && n * row - at < HEIGHT,
      );
      return `<hierarchy>${rows
        .slice(lost)
        .map((n) => `<node text="Q${n}" bounds="[40,${TOP + n * row - at}][200,${TOP + n * row - at + 50}]" />`)
        .join('')}</hierarchy>`;
    }
    if (command.startsWith('dumpsys activity')) return page(at, row, extra);
    if (command.startsWith('dumpsys gfxinfo')) {
      const columns = 'HandleInputStart,SyncQueued,SyncStart,SwapBuffers,DequeueBufferDuration'.slice(
        0,
        old ? 27 : undefined,
      );
      return `x\n\t${ID}/${ID}.ExampleActivity/android.view.ViewRootImpl@1 (visibility=0)\nFlags,IntendedVsync,${columns},\n0,1,2,3,4,5,6,`;
    }
    if (command.startsWith('CLASSPATH=')) {
      go(720 + coast);
      return 'LIFT 5 late 0 ms, 12 moves\n';
    }
    if (command.startsWith('input motionevent')) {
      const ys = [...command.matchAll(/(?:DOWN|MOVE|UP) \d+ (\d+)/g)].map((m) => Number(m[1]));
      expect(ys.at(-1)).toBe(ys.at(-2));
      go(ys[0]! - ys.at(-1)!);
    } else if (command.startsWith('input swipe')) go(60_000);
    return '';
  };
  return { shell, sleep: async () => {}, height: 2400 };
}
const pictures: string[] = [];
const see = (options = {}) => look(phone(options), (name: string) => pictures.push(name));

test('two equal builds do the same work, with a picture at the start and after the same way', async () => {
  const base = await see();
  expect(pictures).toEqual(['start', 'after']);
  expect(base.after.distance).toBe(8 * 1200);
  expect(base.end).toEqual({ rowsInList: 5000, scrollLength: END });
  expect(differences(base, await see())).toEqual([]);
});

test('smaller rows, and more rows mounted, are other work', async () => {
  const base = await see();
  const names = async (options: object) => differences(base, await see(options)).map(([name]) => name);
  expect(await names({ extra: 2 })).toEqual([
    'start rows',
    'start shown',
    'start views',
    'after rows',
    'after shown',
    'after views',
  ]);
  expect(await names({ row: 160 })).toContain('start rowHeights');
});

test('a list that does not move ends the run', async () => {
  await expect(see({ stuck: true })).rejects.toThrow('did not move');
});

test('rows that are missing in the tree end the run', async () => {
  await expect(see({ lost: 4 })).rejects.toThrow('starts at row 4');
  const { shell, ...rest } = phone();
  const half = (command: string) =>
    command.includes('uiautomator') ? shell(command).replaceAll(/<node text="Q[7-9]"[^>]*>/g, '') : shell(command);
  await expect(look({ shell: half, ...rest }, () => {})).rejects.toThrow('screen reader: 9 rows were read');
});

test('says whether the device can be read, and does not compare that between the builds', async () => {
  const base = await see();
  expect(base.reads).toEqual({ coast: 3720, missingColumns: [] });
  const other = await see({ old: true, coast: 2000 });
  expect(other.reads.missingColumns).toEqual(['SyncStart', 'SwapBuffers', 'DequeueBufferDuration']);
  expect(differences(base, other)).toEqual([]);
  await expect(see({ coast: 100 })).rejects.toThrow('did not coast');
});
