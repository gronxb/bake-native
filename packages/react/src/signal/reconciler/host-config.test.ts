import assert from 'node:assert/strict';
import { test } from 'vitest';
import { DefaultEventPriority, DiscreteEventPriority, NoEventPriority } from 'react-reconciler/constants.js';
import { CUSTOM_TYPE, TAG_ID } from '@bake-native/core/host';
import { createHostConfig } from './host-config.js';
import { createRendererState } from './state.js';

function createMockBn() {
  let nextId = 1;
  const log: Array<any[]> = [];
  return {
    log,
    create(tagId: number) {
      const h = { id: nextId++, tagId };
      log.push(['create', tagId, h.id]);
      return h;
    },
    createCustom(customType: number) {
      const h = { id: nextId++, customType };
      log.push(['createCustom', customType, h.id]);
      return h;
    },
    key: (h: any) => h.id,
    insert: (p: any, c: any, b: any) => log.push(['insert', p.id, c.id, b ? b.id : null]),
    remove: (p: any, c: any) => log.push(['remove', p.id, c.id]),
    clear: (r: any) => log.push(['clear', r.id]),
    text: (h: any, t: string) => log.push(['text', h.id, t]),
    style: () => {},
    attr: () => {},
    handlers: () => {},
    commit: () => log.push(['commit']),
  };
}

test('createHostConfig priority, text content, creation, mutation, clearContainer, and detach hooks', () => {
  const state = createRendererState();
  const bn = createMockBn();
  let priority = NoEventPriority;
  let layoutFlushes = 0;
  let hydrationCommits = 0;

  const domContext = {
    state,
    getBn: () => bn,
    scheduleHydrationCommit: () => {
      hydrationCommits++;
    },
  };

  const hc = createHostConfig({
    state,
    domContext,
    getBn: () => bn,
    getPriority: () => priority,
    setPriority: (p: number) => {
      priority = p;
    },
    flushLayoutListeners: () => {
      layoutFlushes++;
    },
    scheduleHydrationCommit: () => {
      hydrationCommits++;
    },
  });

  // Priority resolution
  assert.equal(hc.resolveUpdatePriority(), DefaultEventPriority);
  hc.setCurrentUpdatePriority(DiscreteEventPriority);
  assert.equal(hc.getCurrentUpdatePriority(), DiscreteEventPriority);
  assert.equal(hc.resolveUpdatePriority(), DiscreteEventPriority);

  // shouldSetTextContent
  assert.equal(hc.shouldSetTextContent('bake-text', { children: 'hello' }), true);
  assert.equal(hc.shouldSetTextContent('bake-container', { children: 'hello' }), false);

  // createInstance (standard & custom) and createTextInstance
  const view = hc.createInstance('bake-container', {});
  const custom = hc.createInstance('Custom', { customTypeId: 177 });
  const text = hc.createTextInstance('hi');
  assert.equal(text.tagId, TAG_ID.Text);
  assert.equal(hc.createInstance('bake-header', {}).customType, CUSTOM_TYPE.Header);
  assert.equal(hc.createInstance('bake-custom', { 'data-bake-custom-type': '180' }).customType, 180);
  assert.throws(() => hc.createInstance('div', { customTypeId: 180 }), /unsupported element/);
  assert.equal(state.getMeta(custom).customType, 177);
  assert.equal(state.getMeta(text).text, 'hi');

  // Tree operations & parent tracking
  const root = { id: 0 };
  const container = { root, _hydrationTree: null, _skipCommit: false };
  hc.appendInitialChild(view, text);
  assert.equal(state.parentOf.get(text), view);
  hc.appendChildToContainer(container, view);
  assert.equal(state.parentOf.get(view), root);

  // Text updates and reset
  hc.commitTextUpdate(text, 'hi', 'bye');
  assert.equal(state.getMeta(text).text, 'bye');
  hc.resetTextContent(text);
  assert.equal(state.getMeta(text).text, '');

  // resetAfterCommit respects _skipCommit
  hc.resetAfterCommit({ root, _skipCommit: true });
  assert.equal(layoutFlushes, 0);
  hc.resetAfterCommit(container);
  assert.equal(layoutFlushes, 1);

  // Hydration hooks
  const h1 = { id: 50 };
  const h2 = { id: 51 };
  const hydContainer: any = {
    root,
    _hydrationTree: {
      children: [
        {
          h: h1,
          kind: TAG_ID.View,
          customType: 0,
          children: [{ h: h2, kind: TAG_ID.Text, customType: 0, children: [] }],
        },
      ],
    },
  };
  const first = hc.getFirstHydratableChildWithinContainer(hydContainer);
  assert.equal(first, h1);
  assert.equal(hydContainer._hydrationTree, null);
  assert.equal(hc.getFirstHydratableChild(h1), h2);
  assert.equal(hc.getNextHydratableSibling(h1), null);
  assert.equal(hc.canHydrateInstance(h1, 'bake-container'), h1);
  assert.equal(hc.canHydrateInstance(h1, 'bake-text'), null);
  assert.equal(hc.canHydrateTextInstance(h2), h2);
  assert.equal(hc.describeHydratableInstanceForDevWarnings(h1), `kind(${TAG_ID.View})`);

  hc.hydrateTextInstance(h2, 'adopted');
  hc.commitHydratedInstance(h1, 'bake-container', { onClick: () => {} });
  assert.equal(hydrationCommits, 2);
  assert.equal(state.hydratedKeys.has(50), true);

  // clearContainer cleans hydratedKeys
  hc.clearContainer(hydContainer);
  assert.equal(state.hydratedKeys.size, 0);
  assert.equal(state.handlersByKey.has(50), false);

  // detachDeletedInstance clears pointers & styleMap
  hc.detachDeletedInstance(view);
  assert.equal(state.getMeta(view).styleMap, null);
});

test('React creates no node for a view the host did not register', (t) => {
  const g = globalThis as Record<string, unknown>;
  g.__bn = { invokeModule: (_module: string, _method: string, [id]: [number]) => id === 1234 };
  t.onTestFinished(() => void delete g.__bn);
  const state = createRendererState();
  const bn = createMockBn();
  const getBn = () => bn;
  const scheduleHydrationCommit = () => {};
  const hc = createHostConfig({
    state,
    domContext: { state, getBn, scheduleHydrationCommit },
    getBn,
    getPriority: () => NoEventPriority,
    setPriority: () => {},
    flushLayoutListeners: () => {},
    scheduleHydrationCommit,
  });
  hc.createInstance('bake-custom', { customTypeId: 1234 });
  assert.throws(() => hc.createInstance('bake-custom', { customTypeId: 1235 }), /1235 is not registered on this host/);
  assert.deepEqual(
    bn.log.filter(([op]) => op === 'createCustom').map(([, type]) => type),
    [1234],
  );
});
