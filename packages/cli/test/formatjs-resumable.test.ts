import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { TAG_ID } from '@bake-native/core/host';
import { intlBootstrap, intlPlan } from '@bake-native/compiler';
import { LAZY_CHUNK_RUNTIME, splitNativeChunks } from '../src/native-chunks.ts';
import { buildResumableQrlBootShell, extractOctaneResumablePlan } from '@bake-native/compiler';

// A compiled Octane button and its corresponding baked node. The lazy feature
// uses a different API so loading every registry on first access would fail.
const root = { children: [{ kind: TAG_ID.Text, handlers: 1, children: [], text: 'Idle' }] };
const button = (expr: string) => `
const plan = universalPlan('native', {kind:'host', type:'bake-text', bindings:[['onClick',0]], children:[{kind:'slot',slot:1}]});
const App = defineUniversalComponent('App', () => {
  const [status, setStatus] = useState('Idle');
  return universalValue(plan,[() => setStatus(${expr}),status]);
});`;

for (const [expr, expected, installs] of [
  ["new Intl.PluralRules('en').select(1)", 'one', ['PluralRules']],
  ["new Intl.NumberFormat('en').format(42)", '42', []],
] as const) {
  test(`resumable ${expr} runs in the QRL with no app-main wake`, () => {
    const chunks = [
      { isEntry: true, fileName: 'app.js', code: button(expr) },
      { name: 'feature', fileName: 'feature.js', code: 'exports.ctor = Intl.ListFormat;' },
    ];
    const intl = intlPlan(
      chunks.map((c) => parseAst(c.code)),
      ['ko', 'en'],
      ['ListFormat', ...installs],
    )!;
    const split = splitNativeChunks(chunks, { resumable: true });
    const qrl = extractOctaneResumablePlan(split.rewrittenEntryCode!, parseAst, root);
    assert.equal(qrl?.handlers.length, 1);
    const map = { ...split.chunkMap, [qrl!.chunk.logicalId]: qrl!.chunk.hbcRel };
    const boot = buildResumableQrlBootShell(LAZY_CHUNK_RUNTIME, qrl!, map);
    const loaded: string[] = [];
    const installed: string[] = [];
    const updates: string[] = [];
    const ctx = createContext({
      __bnPrepareIntl(_v: string, tags: string[], apis: string[]) {
        assert.deepEqual([...tags], ['ko', 'en']);
        const I = runInContext('Intl', ctx);
        for (const api of apis) {
          const ctor = I[api];
          Object.defineProperty(I, api, {
            configurable: true,
            get() {
              installed.push(api);
              Object.defineProperty(I, api, { value: ctor });
              return ctor;
            },
          });
        }
      },
      __bn: {
        hasBakedTree: () => true,
        bakedNodeIndex: () => 0,
        bakedNode: () => 1,
        text: (_node: number, value: string) => updates.push(value),
        commit() {},
        evalChunk(id: string) {
          loaded.push(id);
          runInContext(id === qrl!.chunk.hbcRel ? qrl!.chunk.code : split.lazyChunkCode!.get(id)!, ctx);
        },
      },
    });
    runInContext(intlBootstrap(intl) + boot, ctx);
    assert.deepEqual(installed, []);
    assert.deepEqual(loaded, []);
    for (let i = 0; i < 2; i++) assert.equal(ctx.__bnDispatch(1, 'press'), 1);
    assert.deepEqual(updates, [expected]);
    assert.deepEqual(installed, installs);
    assert.deepEqual(loaded, [qrl!.chunk.hbcRel]);
    assert(runInContext('__bnChunk.r("feature").ctor === Intl.ListFormat', ctx));
    assert.deepEqual(installed, [...installs, 'ListFormat']);
    assert.deepEqual(loaded, [qrl!.chunk.hbcRel, map.feature]);
  });
}

test('a module-local Intl reference still requires app-main', () => {
  const code = 'const Intl = getPrivateIntl();' + button("new Intl.PluralRules('en').select(1)");
  assert.equal(extractOctaneResumablePlan(code, parseAst, root), null);
});
