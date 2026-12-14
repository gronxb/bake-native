// Web modules check their arguments against the spec as the native hosts do: the generated web
// glue (tests/native-specs/generated/ProbeSpec.js, `node tools/native-specs.ts`) and
// native-args.js. The calls in tests/native-specs/argument-errors.json are the ones the Rust
// (bake-runtime tests/probe_spec.rs) and Kotlin (ProbeSpecTest) hosts' tests run (the Apple host's is to add): same
// result, same E_ARGUMENT message.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { NativeModuleRegistry, registerWebModule } from './native.js';
import { typeScript } from './native-args.js';
import { parseModuleSpec, tsType, webSpec } from '../../codegen/src/index.ts';
import '../../../tests/native-specs/generated/ProbeSpec.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const { cases } = JSON.parse(readFileSync(join(repo, 'tests/native-specs/argument-errors.json'), 'utf8'));

// The web implementation of Probe: takes anything (the glue checks before it runs).
let calls = 0;
const probe = {
  version: '1.2',
  add: (a, b) => (calls++, a + (b ?? 1)),
  count: (items) => (calls++, items.length),
  move: (p, dx) => (calls++, { ...p, x: p.x + dx }),
  echo: (d) => (calls++, d),
  find: (name) => (calls++, name ?? null),
  ping: () => {
    calls++;
  },
  later: async (ms, value) => (calls++, value),
  fail: async (code) => {
    calls++;
    throw Object.assign(new Error('failed on purpose'), { code });
  },
  apply: (change) => (calls++, change),
  replay: (log) => (calls++, log),
};
registerWebModule('Probe', probe);
const Probe = NativeModuleRegistry.getEnforcing<Record<string, any>>('Probe');

for (const c of cases) {
  test(`${c.call}(${JSON.stringify(c.args).slice(1, -1)}): ${c.ok ? 'taken' : c.message}`, async () => {
    const before = calls;
    let result;
    try {
      result = Probe[c.call](...c.args);
      if (c.async) {
        assert.ok(result instanceof Promise, 'an async member returns a promise, also for a bad call');
        result = await result;
      }
    } catch (e) {
      assert.ok(!c.ok, `rejected: ${e.message}`);
      assert.equal(e.code, 'E_ARGUMENT');
      assert.equal(e.message, c.message);
      assert.equal(calls, before, 'the implementation never runs');
      return;
    }
    assert.ok(c.ok, `taken (${JSON.stringify(result)}), the hosts reject it: ${c.message}`);
    assert.equal(calls, before + 1);
  });
}

test('the module keeps its constants, its keys and its own errors', async () => {
  assert.equal(Probe.version, '1.2');
  assert.deepEqual(Object.keys(Probe).sort(), Object.keys(probe).sort());
  assert.equal(Probe.add(2, 5), 7);
  // An implementation's error is labeled as on the native hosts.
  await assert.rejects(Probe.fail('E_NOPE'), { code: 'E_NOPE', message: 'Probe.fail: failed on purpose' });
  // A module without spec glue is used as registered.
  registerWebModule('Loose', { add: (a, b) => `${a}${b}` });
  const Loose = NativeModuleRegistry.getEnforcing<{ add(a: string, b?: string): string }>('Loose');
  assert.equal(Loose.add('x'), 'xundefined');
});

test("the runtime names every spec's types as the hosts do (tsType)", () => {
  const dirs = [
    ...readdirSync(join(repo, 'registry/modules')).map((d) => join(repo, 'registry/modules', d)),
    join(repo, 'native/specs'),
    join(repo, 'tests/native-specs'),
  ];
  let n = 0;
  for (const dir of dirs) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.native.ts'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      if (/\bextends\s+NativeView\b/.test(text)) continue;
      const spec = parseModuleSpec(text, f);
      // The glue's descriptors, evaluated without its import.
      const body = webSpec(spec)
        .replace(/^import .*$/m, '')
        .replace(/^webSpec\(/m, 'return (');
      const members = new Function(body)();
      for (const m of spec.members.filter((x) => x.kind !== 'constant')) {
        assert.equal(members[m.name][0], m.kind === 'asyncFunction' ? 1 : 0);
        m.params.forEach((p, i) => {
          assert.equal(typeScript(members[m.name][i + 1]), tsType(spec, p.type), `${spec.name}.${m.name}(${p.name})`);
          n++;
        });
      }
    }
  }
  assert.ok(n > 10);
});
