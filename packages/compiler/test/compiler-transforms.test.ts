import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createMockHost, CUSTOM_TYPE, HANDLER_PRESS, TAG_ID } from '@bake-native/core/host';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import {
  buildMultiScreenResumableQrlBundle,
  buildResumableQrlBootShell,
  chunkManifest,
  directSites,
  extractOctaneResumablePlan,
  extractRouteChunkMap,
  formatDirectReport,
  formatjsEnabled,
  guardCanvasOperations,
  hasInteractiveNode,
  HERMES_INTL,
  interactionWakeError,
  intlBootstrap,
  intlInstaller,
  intlMessage,
  intlPlan,
  intlSources,
  intlUses,
  isExtension,
  localeCandidates,
  matchBakedBindings,
  mergeIntlPlans,
  packKinds,
  pageListIssues,
  parseSync,
  version,
} from '../src/index.ts';

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');

describe('compiler transforms, intl, formatjs, resumable, and layout checks', () => {
  test('re-exports @tsrx/oxc parseSync and reports direct style sites', () => {
    const parsed = parseSync('App.tsrx', 'export const x = 1;');
    assert.equal(parsed.errors.length, 0);

    const sites = directSites(`
      import { View } from '@bake-native/octane';
      export default function App() {
        return <View style={{ transform: t$, opacity: alpha + 0.1 }} />;
      }
    `);
    assert.deepEqual(
      sites.map((s) => [s.element, s.prop, s.kind]),
      [
        ['View', 'transform', 'bound'],
        ['View', 'opacity', 'dynamic'],
      ],
    );
    assert.match(formatDirectReport({ files: 1, sites }), /1 direct, 1 through the batch/);
  });

  test('guards optional canvas globals in third-party graphics libraries', () => {
    const code = 'function f(x) { return x instanceof HTMLCanvasElement ? new XRWebGLLayer() : null; }';
    const res = guardCanvasOperations(code, parseAst(code));
    assert.ok(res);
    assert.match(res.code, /typeof HTMLCanvasElement === "function"/);
    assert.match(res.code, /XRWebGLLayer is unavailable on native canvas/);
  });

  test('detects Intl uses and builds FormatJS plans and C++ installers', () => {
    assert.equal(HERMES_INTL.has('NumberFormat'), true);
    assert.equal(formatjsEnabled('ios', ['en']), true);
    assert.equal(formatjsEnabled('web', ['en']), false);
    assert.equal(isExtension('PluralRules'), true);
    assert.ok(localeCandidates('zh-TW').includes('zh-Hant'));
    assert.match(intlMessage('PluralRules', 'ios'), /intl-unsupported/);

    const prog = parseAst('new Intl.PluralRules("en"); new Intl.NumberFormat("en"); typeof Intl.Segmenter;');
    assert.deepEqual(
      intlUses(prog).map((u) => u.name),
      ['PluralRules'],
    );
    const plan = intlPlan([prog], ['en-US']);
    assert.deepEqual(plan, { version, locales: ['en-US'], apis: ['PluralRules'] });
    const merged = mergeIntlPlans([plan!, { version, locales: ['ko'], apis: ['ListFormat'] }]);
    assert.deepEqual(merged?.apis, ['PluralRules', 'ListFormat']);
    assert.deepEqual(intlSources(merged!), ['pluralrules.cpp', 'listformat.cpp']);
    assert.match(intlBootstrap(merged!), /__bnPrepareIntl/);
    assert.deepEqual(packKinds(['DurationFormat']), ['NumberFormat', 'ListFormat']);

    const link = {
      version,
      locales: ['en'],
      apis: ['PluralRules'],
      sdk: '/tmp/sdk',
      packs: [{ kind: 'PluralRules', locale: 'en', tags: ['en'], json: '{"locale":"en"}' }],
    };
    assert.match(intlInstaller(link, false), /bake_app_install_intl/);
    assert.match(intlInstaller(link, true), /constexpr char pack0/);
  });

  test('checks interaction wake and page list layout', () => {
    assert.equal(hasInteractiveNode({ children: [{ handlers: HANDLER_PRESS }] }), true);
    assert.equal(hasInteractiveNode({ children: [{ handlers: 0 }] }), false);
    assert.equal(interactionWakeError('ios', []), null);
    assert.match(interactionWakeError('ios', [''])!.message, /the first screen/);

    const bn = createMockHost();
    const list = bn.create(TAG_ID.View);
    bn.insert(bn.root(), list, null);
    bn.className(list, 'grid-list');
    bn.attr(list, 'data-bake-virtual', '48 100 10 1');
    bn.stylesheet('.grid-list { display: grid }');
    const issues = pageListIssues({ file: 'App.tsrx', mockBn: bn }, postcss);
    assert.deepEqual(
      issues.map((i) => i.id),
      ['list-grid'],
    );
  });

  test('extracts Octane QRL resumable plans, route chunk maps, and boot shells', () => {
    const entry = `
      const p0 = universalPlan('native', {
        kind: 'host',
        type: 'bake-container',
        children: [
          { kind: 'host', type: 'bake-container', bindings: [['onClick', 0]], children: [{ kind: 'slot', slot: 1 }] }
        ]
      });
      const App = defineUniversalComponent('native', function App() {
        const [count, setCount] = useState(0);
        return universalValue(p0, [() => setCount((n) => n + 1), count]);
      });
    `;
    const bakedRoot = {
      kind: TAG_ID.View,
      handlers: 0,
      text: '',
      children: [
        {
          kind: TAG_ID.View,
          handlers: 0,
          text: '',
          children: [{ kind: TAG_ID.View, handlers: HANDLER_PRESS, text: '0', children: [] }],
        },
      ],
    };
    const plan = extractOctaneResumablePlan(entry, parseAst, bakedRoot);
    assert.ok(plan);
    assert.equal(plan.stateCount, 1);
    assert.equal(plan.handlers.length, 1);
    // An app shown only by the entry is inlined into the expression that picks the component.
    const inlined = entry
      .replace('const App =', 'const C =')
      .replace(/\}\);\s*$/, '}) ?? void 0 ?? __resolveRegisteredScreen()?.Component;');
    assert.equal(extractOctaneResumablePlan(inlined, parseAst, bakedRoot)?.handlers.length, 1);
    assert.equal(chunkManifest({ 'app-main': 'chunks/app-main-12345678.hbc' }), '__bnChunk.m={"app-main":"12345678"};');

    const boot = buildResumableQrlBootShell('RUNTIME;', plan, { 'app-main': 'chunks/app-main-12345678.hbc' });
    assert.match(boot, /__bnWake=wake/);

    const multi = buildMultiScreenResumableQrlBundle(
      'RUNTIME;',
      new Map([['/', { ...plan, chunk: { ...plan.chunk, hbcRel: 'chunks/qrl-screen-home-12345678.hbc' } }]]),
      '/',
      { 'app-main': 'chunks/app-main-12345678.hbc' },
    );
    assert.equal(multi.handlerCount, 1);
    assert.match(multi.bootJs, /qrl-screen-/);

    const routes = extractRouteChunkMap(`route('/home', { __bnLoad: () => require('screen-home') });`, parseAst);
    assert.equal(routes.get('/home'), 'screen-home');

    // Bailout cases return null safely.
    assert.equal(extractOctaneResumablePlan('const x = 1;', parseAst, bakedRoot), null);
    assert.equal(extractOctaneResumablePlan(entry, parseAst, { children: [] }), null);
    assert.equal(extractOctaneResumablePlan('not valid {{{ js', parseAst, bakedRoot), null);
  });

  test('routed bindings require View wrappers and the matching Custom subtype', () => {
    const plan = { kind: 'host', type: 'bake-chart', slot: -1, bindings: [['onPress', 0]] as [string, number][] };
    const chart = {
      kind: TAG_ID.Custom,
      customTypeId: CUSTOM_TYPE.Chart,
      text: '',
      handlers: HANDLER_PRESS,
      children: [],
    };
    const wrap = (child: any) => ({ kind: TAG_ID.View, text: '', handlers: 0, children: [child] });
    const root = wrap(wrap(wrap(chart)));
    assert.deepEqual(matchBakedBindings(plan, root, () => false, true)?.eventBindings, [{ bakedIdx: 2, slotIdx: 0 }]);
    for (const type of ['bake-view-video', 'div', 'bake-custom']) {
      assert.equal(
        matchBakedBindings({ ...plan, type }, root, () => false, true),
        null,
      );
    }
    root.children[0].kind = TAG_ID.Text;
    assert.equal(
      matchBakedBindings(plan, root, () => false, true),
      null,
    );
  });

  test('matchBakedBindings handles fragments, contiguous independent slots, and rejects tag mismatches', () => {
    const plan = {
      kind: 'host',
      type: 'bake-container',
      slot: -1,
      children: [
        {
          kind: 'fragment',
          type: '',
          slot: -1,
          children: [
            { kind: 'slot', type: '', slot: 0 },
            { kind: 'host', type: 'bake-container', slot: -1, bindings: [['onClick', 1]], children: [] },
          ],
        },
      ],
    };
    const baked = {
      kind: TAG_ID.View,
      handlers: 0,
      text: '',
      children: [
        {
          kind: TAG_ID.View,
          handlers: 0,
          text: '',
          children: [
            { kind: TAG_ID.Text, handlers: 0, text: 'a', children: [] },
            { kind: TAG_ID.Text, handlers: 0, text: 'b', children: [] },
            { kind: TAG_ID.View, handlers: HANDLER_PRESS, text: '', children: [] },
          ],
        },
      ],
    };
    const matched = matchBakedBindings(plan, baked, (slot: number) => slot === 0, false);
    assert.ok(matched);
    assert.deepEqual(matched.eventBindings, [{ bakedIdx: 3, slotIdx: 1 }]);

    // Tag mismatch returns null.
    const wrongTag = { ...baked, children: [{ ...baked.children[0], kind: TAG_ID.Text }] };
    assert.equal(
      matchBakedBindings(plan, wrongTag, (slot: number) => slot === 0, false),
      null,
    );
  });
});
