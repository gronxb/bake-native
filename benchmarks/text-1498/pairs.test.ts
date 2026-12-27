import { expect, test } from 'vitest';
import { campaign, iosStarts, mounted, orderOf, problem, SIDES } from './pairs.mjs';
import { fault } from './screen.mjs';

/** A device whose runs differ by up to `noise` %, always the same ones, and whose sides cost what `cost` says. */
function device(cost: Record<string, number>, noise = 1) {
  let n = 0;
  const seen: string[] = [];
  const observation = async (side: string, rows: string[]) => {
    seen.push(side);
    n++;
    return Object.fromEntries(
      rows.map((row) => [row, 100 * (cost[side] ?? 1) * (1 + (noise * Math.sin(n * 12.9898)) / 100)]),
    );
  };
  return { observation, seen };
}
async function answer(cost: Record<string, number>, noise?: number) {
  const { observation, seen } = device(cost, noise);
  const kept: string[] = [];
  const said: string[] = [];
  const answers = await campaign(
    ['korean'],
    observation,
    (name: string) => kept.push(name),
    (line: string) => said.push(line),
  );
  return { answer: answers.korean, kept, seen, said };
}

test('a side without a change is ok, one above the limit is not', async () => {
  expect((await answer({ planted: 1.2 })).answer).toBe('ok');
  expect((await answer({ planted: 1.2, new: 1.1 })).answer).toBe('ABOVE 3 %');
});

test('the plan is written before the planted side and the new side run', async () => {
  const { kept, seen } = await answer({ planted: 1.2 });
  expect(kept[10]).toBe('plan');
  expect(kept.slice(0, 10).every((name) => name.startsWith('control-'))).toBe(true);
  expect(seen.slice(0, 20)).toEqual(Array(20).fill('old'));
  expect(seen.slice(20, 24)).toEqual(['old', 'planted', 'planted', 'old']);
  expect(seen.slice(40, 44)).toEqual(['old', 'new', 'new', 'old']);
});

test('a planted fault that nobody sees closes the row, and the new side never runs', async () => {
  const { answer: said, seen } = await answer({ planted: 1 });
  expect(said).toContain('planted fault is not seen');
  expect(seen).not.toContain('new');
});

test('a device that is too restless closes the row after the control', async () => {
  const { answer: said, seen } = await answer({ planted: 1.2 }, 20);
  expect(said).toContain('CANNOT ANSWER (needs');
  expect(seen).toHaveLength(20);
});

test('the order turns round with each pair', () => {
  expect([orderOf(0, 'new'), orderOf(1, 'new')]).toEqual([
    ['old', 'new'],
    ['new', 'old'],
  ]);
});

test('only the three commits with the same pages may run', () => {
  const files = (side: string, file: string) =>
    file.endsWith('commit') ? `${SIDES[side as keyof typeof SIDES]}\n` : 'pages';
  expect(problem('android', ['price', 'coins'], files)).toBeUndefined();
  expect(problem('ios', ['coins'], files)).toContain('rows for ios');
  expect(problem('ios', [], files)).toContain('rows for ios');
  expect(
    problem('ios', ['arabic'], (side: string, file: string) => (side === 'new' ? undefined : files(side, file))),
  ).toContain('new is not built');
  expect(
    problem('ios', ['arabic'], (side: string, file: string) =>
      side === 'new' && !file.endsWith('commit') ? 'x' : files(side, file),
    ),
  ).toContain('other pages');
  for (const commit of Object.values(SIDES)) expect(commit).toMatch(/^[0-9a-f]{40}$/);
});

test('a start counts only with its whole first screen, and with the views of the starts before', () => {
  const line = (more = '') =>
    `text-arabic BAKE_IOS_HYDRATED baked=true viewsBeforeHermes=81 viewsCreatedOnAdopt=0 firstCommitMs=12.5${more}`;
  const starts = iosStarts([line(), 'text-korean x', line(), line()].join('\n'), 'arabic');
  expect(mounted('arabic', starts, {})).toBe(12.5);
  expect(() => mounted('arabic', starts.slice(1), {})).toThrow('2 starts');
  expect(() => mounted('arabic', starts, { arabic: 80 })).toThrow('80 before');
  expect(() =>
    mounted(
      'korean',
      starts.map((one) => ({ ...one, views: 12 })),
      {},
    ),
  ).toThrow('12 views');
  expect(() => iosStarts(line().replace('baked=true', 'baked=false'), 'arabic')).toThrow('not taken over');
});

test('a page whose texts miss their rule, or some of its texts, stops the build', () => {
  const css = '.row.a { padding: 4px; }\n.text.a { color: red; }';
  const page = (count: number, text = ['a', 'text']) => ({
    css,
    nodes: Array.from({ length: count }, (_, i) => [
      { tag: 'View', text: null, parent: null, classList: ['a', 'row'] },
      { tag: 'Text', text: 'x', parent: i * 2, classList: text },
    ]).flat(),
  });
  expect(fault('text-korean', page(40))).toBeUndefined();
  expect(fault('text-korean', page(39))).toContain('39 texts');
  expect(fault('text-korean', page(40, ['text']))).toContain('rule of .text');
});
