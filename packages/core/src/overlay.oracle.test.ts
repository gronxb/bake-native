/**
 * Overlay and Modal share the input policy in overlay.js. Check the order at every
 * mutation, the recipient at release and close, and the active focus and scroll scope.
 *
 * <Overlay visible level={1}/> // passes outside hits to a lower Modal
 * <Modal visible onPressOutside={fn}/> // one outside tap calls fn and keeps it open
 * <Modal visible trapFocus/> // Tab wraps and removal restores a live opener
 * <Modal visible/><Overlay visible/> // Tab goes on into the overlay and back to the modal
 * BackHandler.addEventListener('hardwareBackPress', fn) // runs after layers and IME
 * <Modal visible backdropColor="red"/> // red background, children still scroll
 *
 * Why can two identical looking stacks deliver different taps? A replacement between
 * down and up is a different show, even at the same level. We compare both endpoints
 * and the original show. The BakeNative level rule gives each live show a place in
 * the stack. RN Modal and Lynx pass-through determine its hit region. APG Dialog
 * requires a live focus destination and background containment. RN BackHandler
 * runs in reverse registration order only after the IME and layers decline.
 *
 * Layers that open in one change are shown with the inner one first, because effects run from
 * the leaves up. So O1 moves the open layers inside a layer along when that layer is shown.
 *
 * Enumerate small stacks, every endpoint pair and every two-listener response.
 * Two identities let the model predict each order by comparing levels alone. O3 checks
 * the policy on a ring. O6 to O8 open and close up to three real layers on a small page,
 * in every order and in one change or several. A layer that closes gives the focus back
 * the way it came, also through layers that closed before it. The model counts openers
 * and knows no events. Actual DOM geometry and native color conversion are checked
 * separately by the catalog tests.
 */
import { oracleProperty, differs, pass, type Observation } from '@tanstack/oracles';
import * as policy from './overlay.js';
import { hows, Page, vanishes, type Hidden, type How, type Layer, type Vanish } from '../test/overlay-page-oracle.ts';

function record(observe: (key: string, value: unknown) => void, read: () => unknown) {
  try {
    observe('result', read());
  } catch (error) {
    observe('result', String(error));
  }
}
const flags = [false, true];
const pairs = flags.flatMap((a) => flags.map((b) => [a, b]));
const stacks = pairs.map((pair) => pair.map((passThrough, id) => ({ id, passThrough })));
type Stack = (typeof stacks)[number];
const lists = <T>(values: T[], n: number): T[][] =>
  n ? lists(values, n - 1).flatMap((list) => values.map((v) => [...list, v])) : [[]];
const check = (law: string) => (_: unknown, trace: readonly Observation[], expected: unknown) =>
  differs('result', law, trace[0]?.value, expected) ?? pass;
function wrong(law: string, enumerated: number, name: string, value: unknown) {
  return {
    law,
    name,
    history: { enumerated },
    corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value })),
  };
}

/** Layers 0, 1 and 2 are shown in this order, then the level of one changes. `inside[i]` is around layer `i`. */
type Shows = { inside: (number | null)[]; levels: number[]; change: number };
const around = (inside: Shows['inside'], at: number): number[] =>
  inside[at] === null ? [] : [inside[at], ...around(inside, inside[at])];
// Every way for three layers to be in each other: with a fixed order of shows this is every order.
const shows: Shows[] = lists<number | null>([null, 0, 1, 2], 3)
  .filter((inside) => inside.every((_, at) => !cyclic(inside, at)))
  .flatMap((inside) => lists([0, 1], 3).flatMap((levels) => [0, 1, 2].map((change) => ({ inside, levels, change }))));
function cyclic(inside: Shows['inside'], at: number) {
  let up: number | null = at;
  for (let i = 0; i < 3 && up !== null; i++) up = inside[up];
  return up !== null;
}
/**
 * Whether layer `a` comes before `b` in the show order after the shows up to `last`. A layer was moved last
 * when it or a layer around it was shown. Of those moved by the same show the shown one is first, and the
 * others are as they were before it.
 */
function before(inside: Shows['inside'], a: number, b: number, last: number): boolean {
  const moved = (x: number) => Math.max(...[x, ...around(inside, x)].filter((n) => n <= last));
  const show = moved(a);
  if (show !== moved(b)) return show < moved(b);
  return a === show || (b !== show && before(inside, a, b, show - 1));
}
const o1 = (inside: Shows['inside'], levels: number[], change: number) =>
  6 + shows.findIndex((x) => String([x.inside, x.levels, x.change]) === String([inside, levels, change]));

oracleProperty<number[] | Shows, unknown>({
  id: 'O1',
  owns: ['packages/core/src/overlay.js'],
  law: {
    statement:
      'For every show, hide, level change and detach the active order is ascending level, and within a level the show order. Showing a layer moves it to the end of the show order, followed by the open layers inside it in the order they had. A level change does not change the show order. Hidden and detached nodes are excluded.',
    authority: 'BakeNative Explicit Overlay level > latest show; #892: the native hosts show the outer layer first',
    limits:
      'Two identities, three levels and a reshow, or three layers in any order of shows, with a later level change. The native core orders by level and show number alone. A raw `<bake-modal>` that stays mounted and is shown while a layer inside it is open differs there.',
  },
  histories: [...[0, 1, -1].flatMap((level) => [1, 0].map((first) => [first, level])), ...shows],
  model(history) {
    if (!Array.isArray(history)) {
      const { inside, levels, change } = history;
      const order = (last: number, now: number[]) =>
        [0, 1, 2].slice(0, last + 1).sort((a, b) => now[a] - now[b] || (before(inside, a, b, last) ? -1 : 1));
      const later = levels.map((level, id) => (id === change ? 1 - level : level));
      return [order(0, levels), order(1, levels), order(2, levels), order(2, later)];
    }
    const [first, level] = history;
    const other = 1 - first;
    return [[first], [first, other], level > 0 ? [other, first] : [first, other], [other], [other, first], [first]];
  },
  driver(history, observe) {
    record(observe, () => {
      const active = new Map<number, { id: number; level: number; el: object }>();
      const inside = Array.isArray(history) ? [null, null] : history.inside;
      const el = (id: number) => ({
        id,
        contains: (x: { id: number }) => x.id === id || around(inside, x.id).includes(id),
      });
      const set = (id: number, level: number | null) => {
        policy.update(active, id, level === null ? null : { id, level, el: el(id) });
        return policy.ordered(active.values()).map((v: { id: number }) => v.id);
      };
      if (!Array.isArray(history)) {
        const { levels, change } = history;
        return [...levels.map((level, id) => set(id, level)), set(change, 1 - levels[change])];
      }
      const [first, level] = history;
      return [
        [first, 0],
        [1 - first, 0],
        [first, level],
        [first, null],
        [first, 0],
        [1 - first, null],
      ].map(([id, n]) => set(id!, n));
    });
  },
  check: check('O1'),
  calibrations: [
    wrong('O1', 0, 'document order', [[1], [0, 1], [0, 1], [0], [0, 1], [1]]),
    wrong('O1', 0, 'retained detach', [[1], [1, 0], [1, 0], [0], [0, 1], [0, 1]]),
    wrong('O1', o1([1, null, null], [0, 0, 1], 2), 'the latest show is last, also around another layer', [
      [0],
      [0, 1],
      [0, 1, 2],
      [0, 1, 2],
    ]),
    wrong('O1', o1([2, null, null], [0, 0, 0], 1), 'the inner layer stays before one that opened later', [
      [0],
      [0, 1],
      [2, 0, 1],
      [2, 0, 1],
    ]),
    wrong('O1', o1([1, null, null], [1, 0, 0], 1), 'a show moves only the inner layers of its own level', [
      [0],
      [1, 0],
      [1, 2, 0],
      [2, 0, 1],
    ]),
  ],
});
const ends = [-1, 0, 1];
oracleProperty<{ stack: Stack; down: number; up: number; drag: boolean; swap: boolean; listen: boolean }, unknown>({
  id: 'O2',
  owns: ['packages/core/src/overlay.js'],
  law: {
    statement:
      'For every press and release, children keep hits, pass-through misses fall through and only an uninterrupted tap outside the same highest blocker at both ends fires once without hiding.',
    authority: 'RN Modal explicit visibility and Lynx overlay pass-through',
    limits: 'Drag threshold and pointer capture are adapter inputs.',
  },
  histories: [true, false].flatMap((listen) =>
    stacks.flatMap((stack) =>
      ends.flatMap((down) =>
        ends.flatMap((up) => pairs.map(([drag, swap]) => ({ stack, down, up, drag, swap, listen }))),
      ),
    ),
  ),
  model({ stack, down, up, drag, swap, listen }) {
    const barrier = !stack[1].passThrough ? 1 : !stack[0].passThrough ? 0 : -1;
    return [
      Math.max(down, barrier),
      Math.max(up, barrier),
      listen && !drag && !swap && Math.max(down, up) < barrier ? [barrier] : [],
      [0, 1],
    ];
  },
  driver({ stack, down, up, drag, swap, listen }, observe) {
    record(observe, () => {
      const calls: number[] = [];
      const layers = stack.map((x) => ({ ...x, onPressOutside: listen ? () => calls.push(x.id) : undefined }));
      const start = policy.route(layers, layers[down]);
      const endLayers = swap ? layers.map((x) => ({ ...x })) : layers;
      const end = policy.route(endLayers, endLayers[up]);
      policy.release(start, end, drag);
      return [start?.layer?.id ?? -1, end?.layer?.id ?? -1, calls, layers.map((x) => x.id)];
    });
  },
  check: check('O2'),
  calibrations: [
    wrong('O2', 1, 'swapped blocker fired', [1, 1, [1], [0, 1]]),
    wrong('O2', 0, 'auto-hide', [1, 1, [1], [0]]),
    wrong('O2', 0, 'double fire', [1, 1, [1, 1], [0, 1]]),
    wrong('O2', 0, 'leak', [-1, -1, [], [0, 1]]),
    wrong('O2', 8, 'outside to inside', [1, 1, [1], [0, 1]]),
    wrong('O2', 24, 'inside to outside', [1, 1, [1], [0, 1]]),
  ],
});
oracleProperty<{ live: boolean; lower: boolean; reverse: boolean; index: number }, unknown>({
  id: 'O3',
  owns: ['packages/core/src/overlay.js'],
  law: {
    statement:
      'For every show, hide, detach and Tab in either direction, reject trapping pass-through, cycle through the highest trap and the layers above it, in stack order, and restore a live opener or the next trap’s last focus or the root’s first focus.',
    authority: 'WAI-ARIA APG Dialog (Modal) Pattern and BakeNative Overlay',
    limits: 'Two scopes with three live targets, hidden and detached targets absent.',
  },
  histories: pairs.flatMap(([live, lower]) =>
    flags.flatMap((reverse) => [0, 1, 2].map((index) => ({ live, lower, reverse, index }))),
  ),
  model({ live, lower, reverse, index }) {
    return [true, 1, 4, reverse ? [6, 4, 5][index] : [5, 6, 4][index], live ? 2 : lower ? 3 : 1];
  },
  driver({ live, lower, reverse, index }, observe) {
    record(observe, () => {
      let rejected = false;
      try {
        policy.trap(true, true);
      } catch {
        rejected = true;
      }
      const layers = [
        { id: 0, trapFocus: lower },
        { id: 1, trapFocus: policy.trap(false, true) },
        { id: 2, trapFocus: policy.trap(true, false) },
      ];
      const ring = [4, 5, 6];
      const scope = policy.scope(layers);
      layers.splice(1, 1);
      return [
        rejected,
        scope?.id,
        policy.restore(ring, null, null),
        policy.cycle(ring, ring[index], reverse),
        policy.restore(live ? [1, 2, 3] : [1, 3], 2, policy.scope(layers) ? 3 : null),
      ];
    });
  },
  check: check('O3'),
  calibrations: [
    wrong('O3', 0, 'Tab escaped', [true, 1, 4, 1, 1]),
    wrong('O3', 12, 'ignored opener', [true, 1, 4, 5, 1]),
    wrong('O3', 0, 'dead opener', [true, 1, 4, 5, 2]),
  ],
});
oracleProperty<{ stack: Stack; listen: boolean[]; answers: boolean[]; ime: boolean }, unknown>({
  id: 'O4',
  owns: ['packages/core/src/overlay.js'],
  law: {
    statement:
      'For every Back or Escape, IME consumes first, then the highest blocker or listener without hiding, then BackHandler newest first until true, then the host.',
    authority: 'RN Modal.onRequestClose, BackHandler LIFO and desktop Escape parity',
    limits: 'Composition status supplied by the host.',
  },
  histories: stacks.flatMap((stack) =>
    pairs.flatMap((listen) => pairs.flatMap((answers) => flags.map((ime) => ({ stack, listen, answers, ime })))),
  ),
  model({ stack, listen, answers, ime }) {
    const eligible = stack.filter((x) => listen[x.id] || !x.passThrough).at(-1);
    if (ime) return [true, [], [0, 1]];
    if (eligible) return [true, listen[eligible.id] ? [eligible.id] : [], [0, 1]];
    return [answers.includes(true), answers[1] ? [3] : [3, 2], [0, 1]];
  },
  driver({ stack, listen, answers, ime }, observe) {
    record(observe, () => {
      const calls: number[] = [];
      const layers = stack.map((x) => ({ ...x, onRequestClose: listen[x.id] ? () => calls.push(x.id) : undefined }));
      const handlers = answers.map((a, i) => () => {
        calls.push(2 + i);
        return a;
      });
      return [policy.close(layers, handlers, ime), calls, layers.map((x) => x.id)];
    });
  },
  check: check('O4'),
  calibrations: [
    wrong('O4', 96, 'FIFO', [false, [2, 3], [0, 1]]),
    wrong('O4', 0, 'behind modal', [false, [3, 2], [0, 1]]),
    wrong('O4', 24, 'bypass top', [true, [0], [0, 1]]),
    wrong('O4', 25, 'close during composition', [true, [1], [0, 1]]),
  ],
});
oracleProperty<{ stack: Stack; color: string | undefined; transparent: boolean }, unknown>({
  id: 'O5',
  owns: ['packages/core/src/overlay.js'],
  law: {
    statement:
      'For every active stack only a blocker locks background scroll, inner scrolling stays enabled and explicit backdropColor is shared by Chromium and native.',
    authority: 'WAI-ARIA APG Modal interaction and Chromium parity',
    limits: 'Compares CSS paint inputs. E2E samples pixels.',
  },
  histories: stacks.flatMap((stack) =>
    ['red', 'transparent', undefined].flatMap((color) => flags.map((transparent) => ({ stack, color, transparent }))),
  ),
  model({ stack, color, transparent }) {
    return [stack.some((x) => !x.passThrough), false, color ?? (transparent ? 'transparent' : '#ffffff')];
  },
  driver({ stack, color, transparent }, observe) {
    record(observe, () => {
      return [
        policy.locked(stack, null),
        policy.locked(stack, stack[1]),
        policy.backdrop({ backdropColor: color, transparent }),
      ];
    });
  },
  check: check('O5'),
  calibrations: [
    wrong('O5', 6, 'unlock lower blocker', [false, false, 'red']),
    wrong('O5', 0, 'lock child', [true, true, 'red']),
  ],
});

/** The top focus-trapping layer, or 0 for the page. Layers are numbered from 1 in the order they opened. */
const topTrap = (layers: Layer[]) => layers.map((x) => x.trap).lastIndexOf(true) + 1;
const layerStacks = [1, 2, 3].flatMap((n) =>
  lists(flags, n).flatMap((traps) =>
    lists(flags, n - 1).map((inside) => traps.map((trap, i): Layer => ({ trap, nested: i > 0 && inside[i - 1] }))),
  ),
);

/** `gone`: a control that the app takes away while Tab is down on it. */
type Tabs = { layers: Layer[]; auto: boolean; reverse: boolean; gone?: { id: string; how: Vanish } };
const tabs: Tabs[] = layerStacks.flatMap((layers) =>
  pairs.filter(([auto]) => !auto || layers.length > 1).map(([auto, reverse]) => ({ layers, auto, reverse })),
);
const ringOf = (layers: Layer[]) =>
  layers.flatMap((_, i) => (i + 1 < topTrap(layers) ? [] : ['a', 'b', 'c'].map((name) => i + 1 + name)));
const vanishing: Tabs[] = layerStacks
  .filter(topTrap)
  .flatMap((layers) =>
    flags.flatMap((reverse) =>
      ringOf(layers).flatMap((id) => vanishes.map((how) => ({ layers, auto: false, reverse, gone: { id, how } }))),
    ),
  );

oracleProperty<Tabs, unknown>({
  id: 'O6',
  owns: ['packages/core/src/overlay.js', 'packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every stack of layers, the focus may be in the top focus-trapping layer and in every layer above it, and nowhere else. Tab goes through all of these in stack order, first the trapping layer.',
    authority: 'BakeNative #870: an Overlay above a Modal stays usable',
    limits:
      'Up to three layers of one root on the page of overlay-page-oracle.ts. autoFocus of the first layer comes before any listener.',
  },
  histories: [...tabs, ...vanishing],
  model({ layers, auto, reverse, gone }) {
    const top = topTrap(layers);
    const ring = ringOf(layers);
    if (gone) {
      // A control that only lost the focus is still one of them.
      const rest = ring.filter((id) => id !== gone.id || gone.how === 'blurred');
      return reverse ? rest.reverse() : rest;
    }
    const page = ['0a', '0b', '0c'];
    const all = [...page, ...layers.flatMap((_, i) => ['a', 'b', 'c'].map((name) => i + 1 + name))];
    const allowed = top ? ring : all;
    const tabs = top ? (reverse ? [...ring].reverse() : [...ring.slice(1), ring[0]]) : [];
    const late = [0, ...layers.map((_, i) => i + 1)].filter((n) => n >= top).map((n) => n + 'd');
    return [
      auto && !layers.at(-1)!.trap ? layers.length + 'c' : null,
      all.filter((id) => allowed.includes(id)),
      true,
      tabs,
      late,
    ];
  },
  driver({ layers, auto, reverse, gone }, observe) {
    record(observe, () => {
      const page = new Page(layers);
      try {
        page.open(auto);
        if (gone) {
          const { id, how } = gone;
          (how === 'box removed' ? page.box(id) : page.control(id)).focus();
          page.tab(reverse, how);
          // All of them once. The law does not say where Tab goes on, so the list starts at the end of the ring.
          const around = [page.focused()];
          while (around.length < ringOf(layers).length - (how === 'blurred' ? 0 : 1)) {
            page.tab(reverse);
            around.push(page.focused());
          }
          const ends = ringOf(layers).filter((x) => around.includes(x));
          const at = around.indexOf(ends.at(reverse ? -1 : 0)!);
          return [...around.slice(at), ...around.slice(0, at)];
        }
        const opened = auto && !layers.at(-1)!.trap ? page.focused() : null;
        const top = topTrap(layers);
        const ids = page.layers.flatMap((_, i) => ['a', 'b', 'c'].map((name) => i + name));
        const held = new Set<string>();
        const landed = ids.map((id) => {
          page.control(id).focus();
          if (page.focused() === id) held.add(id);
          return page.focused();
        });
        const tabs: string[] = [];
        if (top) {
          page.control(top + 'a').focus();
          for (let i = 0; i < 3 * (layers.length + 1 - top); i++) {
            page.tab(reverse);
            tabs.push(page.focused());
          }
        }
        // A control that mounts now with `autoFocus` asks for the focus before anything can stop it.
        const late = page.layers.map((_, i) => i + 'd').filter((id) => page.mount(id));
        return [opened, ids.filter((id) => held.has(id)), landed.every((id) => held.has(id)), tabs, late];
      } finally {
        page.close(
          layers.map((_, i) => i + 1),
          'cleaned first',
        );
      }
    });
  },
  check: check('O6'),
  calibrations: [
    wrong('O6', 0, 'the page takes the focus', [
      null,
      ['0a', '0b', '0c', '1a', '1b', '1c'],
      true,
      ['1b', '1c', '1a'],
      ['1d'],
    ]),
    wrong('O6', tabs.length + 4, 'Tab passes a control by after another has lost the focus', ['1a', '1c']),
  ],
});

/** Whether layer `n` is, or is around, the layer `at`. */
const isInside = (layers: Layer[], at: number, n: number): boolean =>
  at === n || (at > 0 && layers[at - 1].nested && isInside(layers, at - 1, n));

type Closing = {
  layers: Layer[];
  focus: number;
  order: number[];
  how: How;
  auto: boolean;
  dead: boolean;
  /** The user has clicked beside every control. */
  nowhere?: boolean;
  /** The app has hidden the layer that has the focus. */
  hidden?: Hidden;
};
const orders = (rest: number[]): number[][] => [
  [],
  ...rest.flatMap((n) => orders(rest.filter((x) => x !== n)).map((tail) => [n, ...tail])),
];
// Legal: the focus is where O6 allows it, and a layer goes with the one it is inside.
const closings: Closing[] = layerStacks.flatMap((layers) =>
  orders(layers.map((_, i) => i + 1))
    .filter((order) => order.length && layers.every((x, i) => !x.nested || !order.includes(i) || order.includes(i + 1)))
    .flatMap((order) =>
      [0, ...layers.map((_, i) => i + 1)]
        .filter((focus) => focus >= topTrap(layers))
        .flatMap((focus) =>
          hows.flatMap((how) =>
            [
              [false, false],
              [false, true],
              [true, false],
            ]
              .filter(([auto]) => !auto || layers.length > 1)
              .map(([auto, dead]) => ({ layers, focus, order, how, auto, dead })),
          ),
        ),
    ),
);
function closeLayers(
  { layers, focus, order, how, auto, dead, nowhere, hidden }: Closing,
  observe: Parameters<typeof record>[0],
) {
  record(observe, () => {
    const page = new Page(layers);
    try {
      page.open(auto);
      // The top trap has had the focus on `c` before, so that is its last focus.
      if (dead && topTrap(layers)) page.control(topTrap(layers) + 'c').focus();
      page.control(focus + 'c').focus();
      if (hidden) page.layers[focus].hidden = hidden;
      if (nowhere || hidden) page.activeElement.blur();
      if (dead) for (let i = 0; i <= layers.length; i++) page.control(i + 'b').disabled = true;
      page.close(order, how);
      return page.focused();
    } finally {
      page.close(
        layers.map((_, i) => i + 1),
        'cleaned first',
      );
    }
  });
}

const inside = closings.filter(({ focus, order }) => order.includes(focus));
oracleProperty<Closing, unknown>({
  id: 'O7',
  owns: ['packages/core/src/overlay.js', 'packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every closing layer: if the focus was inside it, it goes to the element that had the focus when the layer opened. If that element is in a layer that has closed by then, it goes on to that layer’s opener, and so on. If there is none that can take it, it goes to the last or first focus of the top trap that is open. With no trap open, a closing trap gives it to the root’s first focus, and any other layer leaves it on the body.',
    authority: 'HTML dialog close steps and hide popover algorithm; BakeNative #870 for several layers',
    limits: 'Up to three layers of one root. The first layer opens without autoFocus.',
  },
  histories: [
    ...inside,
    ...inside
      .filter(({ focus, dead }) => focus && !dead)
      .flatMap((closing) => (['display', 'visibility'] as const).map((hidden) => ({ ...closing, hidden }))),
  ],
  model({ layers, focus, order, dead }) {
    if (!dead) {
      let opener = focus - 1;
      while (order.includes(opener)) opener--;
      return opener + 'b';
    }
    let at = focus;
    for (const [i, n] of order.entries()) {
      if (!isInside(layers, at, n)) continue;
      const open = layers.map((x, l) => ({ ...x, trap: x.trap && !order.slice(0, i + 1).includes(l + 1) }));
      at = topTrap(open);
      if (!at) return layers[n - 1].trap ? '0a' : 'body';
    }
    return at + (at === topTrap(layers) ? 'c' : 'a');
  },
  driver: closeLayers,
  check: check('O7'),
  calibrations: [wrong('O7', 0, 'the first control of the page', '0a'), wrong('O7', 0, 'the focus is lost', 'body')],
});

const elsewhere = closings.filter(({ focus, order }) => focus > 0 && !order.includes(focus));
oracleProperty<Closing, unknown>({
  id: 'O8',
  owns: ['packages/core/src/overlay.js', 'packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every closing layer: if the focus is in another layer that stays open, or if the user has taken it off every control and the layer does not trap it, it does not move. Focus that is on the body because its control was removed or hidden with the layer counts as still inside that layer.',
    authority:
      'HTML hide popover algorithm and dialog focusing steps: an inert element takes no focus; BakeNative #870',
    limits: 'Up to three layers of one root on the page of overlay-page-oracle.ts.',
  },
  histories: [
    ...elsewhere,
    ...closings
      .filter(({ layers, focus, order, dead }) => focus > 0 && !dead && order.every((n) => !layers[n - 1].trap))
      .map((closing) => ({ ...closing, nowhere: true })),
  ],
  model: ({ focus, nowhere }) => (nowhere ? 'body' : focus + 'c'),
  driver: closeLayers,
  check: check('O8'),
  calibrations: [
    wrong('O8', 0, 'the opener takes the focus', '0b'),
    wrong('O8', elsewhere.length, 'the opener takes the focus from nowhere', '0b'),
  ],
});
