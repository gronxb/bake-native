/**
 * Check where web-overlay.js draws the open layers, and what it leaves usable, on a page that
 * changes while they are open. Read after each opening, mount, move, level change and close.
 *
 * <View style={{ opacity: 0.5 }}><Modal visible/></View> // in the browser's top layer, not in the View
 * <Modal visible level={1}/><Overlay visible/> // drawn as O1 orders them: the Modal is on top
 * <Modal visible/>{late && <Pressable/>} // the button that mounts now is inert until the Modal closes
 *
 * A list row with an open Modal in it moves to the end of the list. Why is the Modal gone from
 * the screen? The browser closes a popover whose element is taken out of the page, also when it
 * goes straight back in, and sends no event for it. So the layers are read again after a change
 * of the elements around them.
 *
 * The top layer is a stack: the popover shown last is the highest, and nothing else changes the
 * order. A layer that opens below another one is therefore shown first, and the other one again.
 * Being shown gives the focus to an `autofocus` element in the popover. A renderer has given the
 * focus by then, and the user can have moved it since. The attribute is the app's and stays.
 *
 * O9: for every set of open layers, the drawn order is the active order (O1). A layer drawn above
 * the one that has the focus would hide what the user types in. J2 top layer: for every history of
 * opening, closing, level changes and moves in the page, each open layer is in the top layer and
 * showing it moves no focus by itself, and while a layer traps the focus only that layer and those above it
 * are usable, also in content that mounts later (#892, #871).
 *
 * The model reads the tree of the plan. It sorts the open layers by level and show order,
 * and takes a control as usable when the nearest layer around it is the top trap or above it. It
 * knows no popover, observer or inert element. The histories put up to three layers in the page,
 * in a part that moves, or in each other, opened one by one or in one change, inner effects first.
 * The driver reads the order from the popovers of overlay-page-oracle.ts and from the z-index.
 *
 * Limits: a browser without popovers keeps the order of the z-index, but parents with styles of
 * their own can still cover a layer there. `inert` that the app sets on an element which is
 * inert already is lost when the layer closes (#702). Real painting is checked in
 * tests/e2e/layers-web.
 */
import { oracleProperty, differs, pass, type Observation } from '@tanstack/oracles';
import { syncOverlay } from './web-overlay.js';
import { El, Page } from '../test/overlay-page-oracle.ts';

type Place = 'page' | 'row' | 'below';
type Spec = { place: Place; level: number; trap: boolean };
type History = { layers: Spec[]; together: boolean; firstCloses: boolean; popovers: boolean };
type Reading = { drawn: number[]; usable: string[] };

const flags = [false, true];
const specs = (place: Place) => [0, 1].flatMap((level) => flags.map((trap): Spec => ({ place, level, trap })));
const grow = (stacks: Spec[][], places: Place[]) =>
  stacks.flatMap((stack) => places.flatMap((place) => specs(place).map((spec) => [...stack, spec])));
const one = grow([[]], ['page', 'row']);
const two = grow(one, ['page', 'row', 'below']);
// Three layers: the first is in the row, and each way to be in each other.
const three = grow(grow(grow([[]], ['row']), ['row', 'below']), ['row', 'below']);
const histories: History[] = [...one, ...two, ...three].flatMap((layers, i) =>
  flags.map((together) => ({ layers, together, firstCloses: i % 2 === 1, popovers: i % 5 !== 3 })),
);

/** The layers around layer `n`, the nearest first. Layers are numbered from 0. */
const around = (layers: Spec[], n: number): number[] =>
  n > 0 && layers[n].place === 'below' ? [n - 1, ...around(layers, n - 1)] : [];
/** Effects run from the leaves up: a layer after all that are inside it, else in the order of the page. */
function shows({ layers, together }: History) {
  const all = layers.map((_, n) => n);
  if (!together) return all;
  const inside = (parent: number | null): number[] =>
    all.filter((n) => (around(layers, n)[0] ?? null) === parent).flatMap((n) => [...inside(n), n]);
  // Layers of the page come before the row.
  const roots = inside(null);
  const root = (n: number) => layers[around(layers, n).at(-1) ?? n].place;
  return [...roots.filter((n) => root(n) === 'page'), ...roots.filter((n) => root(n) === 'row')];
}
/** Which layers are open in each step, and their levels then. The last step has none. */
function plan(history: History) {
  const { layers, together, firstCloses } = history;
  const all = layers.map((_, n) => n);
  const levels = layers.map((x) => x.level);
  const raised = levels.map((level, n) => (n ? level : 2));
  const steps: { name: string; open: number[]; levels: number[]; late: boolean }[] = [];
  const add = (name: string, open: number[], now: number[], late: boolean) =>
    steps.push({ name, open, levels: now, late });
  if (together) add('open', all, levels, false);
  else for (const n of all) add('open', all.slice(0, n + 1), levels, false);
  add('mount', all, levels, true);
  add('move', all, levels, true);
  add('level', all, raised, true);
  // A layer goes with the one it is inside.
  let open = all;
  while (open.length) {
    const closing = firstCloses ? open[0] : open.at(-1)!;
    open = open.filter((n) => n !== closing && !around(layers, n).includes(closing));
    add('close', open, raised, true);
  }
  return steps;
}
function predict(history: History): Reading[] {
  const { layers } = history;
  // O1: a show moves the open layers inside the layer along.
  const shown = shows(history).reduce<number[]>((order, n) => {
    const inside = order.filter((x) => around(layers, x).includes(n));
    return [...order.filter((x) => !inside.includes(x)), n, ...inside];
  }, []);
  return plan(history).map(({ open, levels, late }) => {
    const drawn = shown.filter((n) => open.includes(n)).sort((a, b) => levels[a] - levels[b]);
    const top = drawn.filter((n) => layers[n].trap).at(-1);
    const above = top === undefined ? drawn : drawn.slice(drawn.indexOf(top));
    const names = [...(top === undefined ? ['page', 'row'] : []), ...above.map((n) => 'layer' + n)];
    return { drawn, usable: names.flatMap((x) => (late ? [x, 'late ' + x] : [x])).sort() };
  });
}

function run(history: History, observe: (key: string, value: unknown) => void) {
  const { layers, popovers } = history;
  const page = new Page([]);
  page.popovers = popovers;
  page.root.children = [];
  const places: Record<string, El> = { page: page.root };
  const control = (name: string) => Object.assign(new El(page, name), { tabIndex: 0 });
  const make = (name: string) => {
    places[name] = new El(page, name);
    places[name].append(control(name));
    return places[name];
  };
  const layer = (n: number) => places['layer' + n];
  const attach = (n: number) => {
    const el = make('layer' + n);
    el.children[0].autofocus = true;
    (layers[n].place === 'below' && n
      ? layer(n - 1)
      : places[layers[n].place === 'below' ? 'row' : layers[n].place]
    ).append(el);
  };
  const sync = (n: number, level: number) =>
    syncOverlay(layer(n) as never, { level, trapFocus: layers[n].trap, passThrough: !layers[n].trap });
  const readings: Reading[] = [];
  const tops: number[][] = [];
  const lost: string[] = [];
  let open: number[] = [];
  try {
    page.root.append(control('page'), make('row'), control('end'));
    page.root.children[0].focus();
    for (const step of plan(history)) {
      const added = step.open.filter((n) => !open.includes(n));
      const gone = open.filter((n) => !step.open.includes(n));
      if (step.name === 'open') {
        added.forEach(attach);
        for (const n of shows(history)) if (added.includes(n)) sync(n, step.levels[n]);
      }
      if (step.name === 'mount') for (const [name, el] of Object.entries(places)) el.append(control('late ' + name));
      if (step.name === 'move') page.root.append(places.row);
      if (step.name === 'level') sync(0, step.levels[0]);
      if (step.name === 'close') {
        for (const n of gone) if (!gone.some((x) => around(layers, n).includes(x))) layer(n).remove();
        for (const n of gone) syncOverlay(layer(n) as never, null);
      }
      open = step.open;
      page.ended();
      const zIndex = (n: number) => Number((layer(n).style as { zIndex: string }).zIndex);
      const usable = page.root.querySelectorAll().filter((el) => el.id !== 'end' && !el.up((x) => x.inert));
      readings.push({
        drawn: [...open].sort((a, b) => zIndex(a) - zIndex(b)),
        usable: usable.map((el) => el.id).sort(),
      });
      tops.push(page.top.map((el) => Number(el.id.slice(5))));
      lost.push(...open.filter((n) => !layer(n).children[0].autofocus).map((n) => step.name + ' layer' + n));
    }
    observe('drawn', popovers ? tops : readings.map((x) => x.drawn));
    observe(
      'below',
      readings.map((x) => x.drawn),
    );
    observe(
      'usable',
      readings.map((x) => x.usable),
    );
    observe('stolen', page.stolen);
    observe('lost', lost);
  } catch (error) {
    observe('drawn', String(error));
  } finally {
    for (const n of open) syncOverlay(layer(n) as never, null);
  }
}
const read = (trace: readonly Observation[], key: string) => trace.find((o) => o.checkpoint === key)?.value;

oracleProperty<History, number[][]>({
  id: 'O9',
  owns: ['packages/core/src/overlay.js', 'packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement: 'For every set of open layers, the drawn order is the active order.',
    authority: 'O1; the native hosts draw, focus and press in one order (bake-core overlays.rs); BakeNative #892',
    limits: 'Up to three layers of one root. Without popovers, only the order of the z-index.',
  },
  histories,
  model: (history) => predict(history).map((x) => x.drawn),
  driver: run,
  check: (_, trace, expected) =>
    differs('drawn', 'O9', read(trace, 'drawn'), expected) ??
    differs('below', 'O9', read(trace, 'below'), expected) ??
    pass,
  calibrations: [
    {
      law: 'O9',
      name: 'the layer that opened last is on top',
      history: {
        enumerated: histories.findIndex((x) => x.layers.length === 2 && x.layers[0].level > x.layers[1].level),
      },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: [[0], [0, 1], [0, 1], [0, 1], [0, 1], [0], []] })),
    },
  ],
});

oracleProperty<History, unknown>({
  id: 'J2 top layer',
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every history of opening, closing, level changes and moves in the page, each open layer in the page is in the browser’s top layer and showing it there moves no focus by itself; and while a layer traps the focus, only it and the layers above it are usable, also in content that mounts later, until it closes.',
    authority: 'HTML popover: show popover and removing steps; BakeNative #892 and #871',
    limits:
      'Up to three layers of one root; one move of a part of the page and one mount in each part. Without popovers the layers are not in the top layer. What the app makes inert is J2 containment’s.',
  },
  histories,
  model: (history) => [
    predict(history).map((x) => (history.popovers ? [...x.drawn].sort() : [])),
    predict(history).map((x) => x.usable),
    [],
    [],
  ],
  driver: run,
  check: (history, trace, expected) => {
    const drawn = read(trace, 'drawn');
    const top = Array.isArray(drawn) ? drawn.map((x) => (history.popovers ? [...x].sort() : [])) : drawn;
    const seen = [top, ...['usable', 'stolen', 'lost'].map((key) => read(trace, key))];
    return differs('usable', 'J2 top layer', seen, expected) ?? pass;
  },
  calibrations: [
    {
      law: 'J2 top layer',
      name: 'content that mounted later is usable',
      history: { enumerated: histories.findIndex((x) => x.layers[0].trap) },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'usable'
            ? { ...o, value: (o.value as string[][]).map((x, i) => (i === 1 ? [...x, 'late page'] : x)) }
            : o,
        ),
    },
    {
      law: 'J2 top layer',
      name: 'a moved layer is closed',
      history: { enumerated: histories.findIndex((x) => x.popovers && x.layers[0].place === 'row') },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'drawn' ? { ...o, value: (o.value as number[][]).map((x, i) => (i === 2 ? [] : x)) } : o,
        ),
    },
    {
      law: 'J2 top layer',
      name: 'being shown gives the focus of a field outside to the `autofocus` child',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'stolen' ? { ...o, value: ['page -> layer0'] } : o)),
    },
    {
      law: 'J2 top layer',
      name: 'the `autofocus` of the app is gone',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'lost' ? { ...o, value: ['open layer0'] } : o)),
    },
  ],
});
