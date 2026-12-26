// Proof probe for docs/design/view-ref.md, against a fake `__bn` that records calls. `applied` is
// what the fake core answers for a translate or transform: true when it set the host view at once.
//   Part 1: signal-driver.js's write table (setTransformDirect / setOpacityDirect).
//   Part 2: host-runtime.js's native ViewRef (SignalViewRef), loaded with the compile-time flags
//           `bake build` defines; the session's node lookup is stubbed for element id 42.
//   node docs/design/view-ref/probe.mjs
for (const k of ['CANVAS', 'DEV', 'DIALOGS', 'ELEMENT_API', 'FRAME_EXCLUDED', 'MATCH_MEDIA', 'MEDIA', 'PAGE_ELEMENTS', 'PHASE_TIMINGS',
  'POPOVER', 'VISIBILITY', 'WEB_CRYPTO', 'WEB_FETCH'])
  Reflect.set(globalThis, `__BAKE_${k}__`, false);
Reflect.set(globalThis, '__BAKE_VIEW_REF__', true);

/** @type {string[]} */
const calls = [];
let applied = true;
const bn = new Proxy(
  {},
  {
    get: (_, name) =>
      name === 'then'
        ? undefined
        : () => {
            calls.push(String(name));
            if (name === 'translate' || name === 'transform') return applied;
            if (name === 'bindTranslation')
              return (/** @type {number} */ x, /** @type {number} */ y) => {
                calls.push(`bound(${x},${y})`);
                return applied;
              };
            if (name === 'root' || name === 'create') return {};
            if (name === 'key') return 1;
            return undefined;
          },
  },
);
Reflect.set(globalThis, '__bn', bn);
const { createSignalSession } = await import('../../../packages/core/src/host.js');
const { transform } = await import('../../../packages/core/src/transform.js');
// The runtime installs view refs as a side effect after the probe sets the build flags.
await import(new URL('../../../packages/core/src/host-runtime.js', import.meta.url).href);
/** @type {{ref(node: {id: number}): {setTransform(...args: unknown[]): boolean}}} */
const viewRefs = Reflect.get(globalThis, '__bakeViewRefs');

const shown = ['translate', 'transform', 'opacity', 'commit', 'bindTranslation'];
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
/** @param {string} label */
const show = (label) => {
  console.log(label, calls.filter((c) => shown.includes(c) || c.startsWith('bound')).join(' ') || '(none)');
  calls.length = 0;
};

console.log('-- part 1: signal-driver.js');
const session = createSignalSession(bn);
session.nodes.set(5, { id: 5, handle: {}, children: [] });
for (const now of [true, false]) {
  applied = now;
  calls.length = 0;
  session.setTransformDirect(5, transform().translate(3, 4));
  await turn();
  show(`translate (applied ${now}):`);
  session.setTransformDirect(5, transform().translate(3, 4).rotate(30));
  await turn();
  show(`rotate (applied ${now}):`);
}
session.setOpacityDirect(5, 0.5);
await turn();
show('opacity:');
console.log('missing node:', session.setTransformDirect(99, transform().translate(1, 1)));

console.log('-- part 2: host-runtime.js SignalViewRef');
const rec = { id: 42, handle: { node: 42 }, children: [] };
const get = Map.prototype.get;
Map.prototype.get = function (k) {
  return k === 42 ? rec : get.call(this, k);
};
const ref = viewRefs.ref({ id: 42 });
applied = true;
calls.length = 0;
ref.setTransform(3, 4);
ref.setTransform(5.5, -6);
await turn();
show('setTransform(3, 4) then (5.5, -6):');
ref.setTransform(transform().translate(7, 8));
await turn();
show('setTransform(transform().translate(7, 8)):');
ref.setTransform(transform().translate(1, 2).rotate(30));
await turn();
show('setTransform(translate+rotate):');
applied = false;
ref.setTransform(1, 1);
await turn();
show('setTransform(1, 1), core defers:');
for (const args of [[0, Infinity], [NaN, 0], [5], [0, null], ['translate(1px, 2px)'], [transform().translate(NaN, 0)]]) {
  let out;
  try {
    ref.setTransform(...args);
    out = 'no throw';
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    out = `${e.constructor.name}: ${e.message}`;
  }
  console.log(`setTransform(${args.map((a) => (typeof a === 'object' && a !== null && '$$bakeTransform' in a ? 'transform() with NaN' : typeof a === 'string' ? `'${a}'` : String(a))).join(', ')}) ->`, out);
}
show('calls after the bad arguments:');
const gone = viewRefs.ref({ id: 43 });
console.log('node the core does not have, setTransform(1, 2) ->', gone.setTransform(1, 2));
show('calls for it:');
Map.prototype.get = get;
