// node --test packages/core/src/dialogs.test.ts
// alert() / confirm() / prompt() on the native targets (dialogs.js) against a fake `native.BakeDialogs`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { installDialogs } from './dialogs.js';

/** A global with a fake BakeDialogs whose dialogs stay open until the test answers them. */
function sandbox(module = 'fake') {
  const shown = [];
  const warnings = [];
  const answer =
    (what) =>
    (message, defaultValue) =>
      new Promise((resolve, reject) => shown.push({ what, message, defaultValue, resolve, reject }));
  const g = { console: { warn: (m) => warnings.push(m) } };
  if (module === 'fake')
    g.__bnModules = { BakeDialogs: { alert: answer('alert'), confirm: answer('confirm'), prompt: answer('prompt') } };
  else if (module) g.__bnModules = { BakeDialogs: module };
  installDialogs(g);
  return { g, shown, warnings };
}

const tick = () => new Promise((r) => setImmediate(r));

test('confirm resolves the button pressed as a boolean; alert resolves undefined', async () => {
  const { g, shown } = sandbox();
  const ok = g.confirm('Delete?');
  await tick();
  assert.deepEqual(
    shown.map((s) => [s.what, s.message]),
    [['confirm', 'Delete?']],
  );
  shown[0].resolve(true);
  assert.equal(await ok, true);
  const cancel = g.confirm('Again?');
  await tick();
  shown[1].resolve(false);
  assert.equal(await cancel, false);
  const done = g.alert('Saved');
  await tick();
  shown[2].resolve();
  assert.equal(await done, undefined);
});

test('the message is converted as the web converts it', async () => {
  const { g, shown } = sandbox();
  g.alert();
  g.alert(42);
  g.alert({ toString: () => 'obj' });
  g.confirm(null);
  for (let i = 0; i < 4; i++) {
    await tick();
    shown[i].resolve(true);
  }
  await tick();
  assert.deepEqual(
    shown.map((s) => s.message),
    ['', '42', 'obj', 'null'],
  );
});

test('one dialog at a time, in call order', async () => {
  const { g, shown } = sandbox();
  const order = [];
  const a = g.alert('first').then(() => order.push('first'));
  const b = g.confirm('second').then((v) => order.push(`second ${v}`));
  const c = g.alert('third').then(() => order.push('third'));
  await tick();
  assert.deepEqual(
    shown.map((s) => s.message),
    ['first'],
    'the second waits for the first to close',
  );
  shown[0].resolve();
  await tick();
  assert.deepEqual(
    shown.map((s) => s.message),
    ['first', 'second'],
  );
  shown[1].resolve(true);
  await tick();
  shown[2].resolve();
  await Promise.all([a, b, c]);
  assert.deepEqual(order, ['first', 'second true', 'third']);
});

test('a dialog that fails resolves as Cancel, warns, and the next one still shows', async () => {
  const { g, shown, warnings } = sandbox();
  const first = g.confirm('a');
  const second = g.confirm('b');
  await tick();
  shown[0].reject(Object.assign(new Error('no window to present from'), { code: 'E_UNAVAILABLE' }));
  assert.equal(await first, false);
  await tick();
  shown[1].resolve(true);
  assert.equal(await second, true);
  assert.deepEqual(warnings, ['confirm(): no window to present from; resolving as Cancel']);
});

test('a module that throws synchronously resolves as Cancel', async () => {
  const { g, warnings } = sandbox({
    alert: () => {
      throw new Error('boom');
    },
    confirm: () => {
      throw new Error('boom');
    },
  });
  assert.equal(await g.confirm('x'), false);
  assert.equal(await g.alert('x'), undefined);
  assert.equal(warnings.length, 2);
});

test('confirm counts only true as OK', async () => {
  const { g } = sandbox({ alert: async () => {}, confirm: async () => 1 });
  assert.equal(await g.confirm('x'), false);
});

test('a root without BakeDialogs resolves as Cancel at once and warns; the bake preview stays quiet', async () => {
  const { g, warnings } = sandbox(null);
  assert.equal(await g.confirm('x'), false);
  assert.equal(await g.alert('x'), undefined);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /no system dialogs/);
  const preview = { __bakeBakePreview: true, console: { warn: () => assert.fail('warned in the preview') } };
  installDialogs(preview);
  assert.equal(await preview.confirm('x'), false);
});

test('alert, confirm and prompt are non-enumerable globals that return a Promise', () => {
  const { g } = sandbox({ alert: async () => {}, confirm: async () => true, prompt: async () => 'ok' });
  assert.ok(!Object.keys(g).includes('alert'));
  assert.ok(!Object.keys(g).includes('confirm'));
  assert.ok(!Object.keys(g).includes('prompt'));
  assert.ok(g.alert('x') instanceof Promise);
  assert.ok(g.confirm('x') instanceof Promise);
  assert.ok(g.prompt('x') instanceof Promise);
});

test('prompt resolves entered string (including empty string), and null on Cancel or non-string', async () => {
  const { g, shown } = sandbox();
  const p1 = g.prompt('Name?', 'Alice');
  await tick();
  assert.deepEqual(
    shown.map((s) => [s.what, s.message, s.defaultValue]),
    [['prompt', 'Name?', 'Alice']],
  );
  shown[0].resolve('Bob');
  assert.equal(await p1, 'Bob');

  const p2 = g.prompt('Clear?', 'old');
  await tick();
  shown[1].resolve('');
  assert.equal(await p2, '');

  const p3 = g.prompt('Cancel?');
  await tick();
  shown[2].resolve(null);
  assert.equal(await p3, null);

  const p4 = g.prompt('Undefined?');
  await tick();
  shown[3].resolve(undefined);
  assert.equal(await p4, null);

  const p5 = g.prompt('Non-string?');
  await tick();
  shown[4].resolve(123);
  assert.equal(await p5, null);
});

test('prompt coerces message and defaultValue like the web', async () => {
  const { g, shown } = sandbox();
  const calls = [
    g.prompt(),
    g.prompt(42),
    g.prompt('q', 99),
    g.prompt(null, null),
    g.prompt({ toString: () => 'm' }, { toString: () => 'd' }),
  ];
  for (let i = 0; i < calls.length; i++) {
    await tick();
    shown[i].resolve('ok');
  }
  await Promise.all(calls);
  assert.deepEqual(
    shown.map((s) => [s.message, s.defaultValue]),
    [
      ['', ''],
      ['42', ''],
      ['q', '99'],
      ['null', 'null'],
      ['m', 'd'],
    ],
  );
});

test('prompt queues FIFO with alert and confirm', async () => {
  const { g, shown } = sandbox();
  const order = [];
  const a = g.alert('one').then(() => order.push('one'));
  const b = g.prompt('two', 'def').then((v) => order.push(`two ${v}`));
  const c = g.confirm('three').then((v) => order.push(`three ${v}`));
  await tick();
  assert.deepEqual(
    shown.map((s) => s.what),
    ['alert'],
  );
  shown[0].resolve();
  await tick();
  assert.deepEqual(
    shown.map((s) => s.what),
    ['alert', 'prompt'],
  );
  shown[1].resolve('hi');
  await tick();
  assert.deepEqual(
    shown.map((s) => s.what),
    ['alert', 'prompt', 'confirm'],
  );
  shown[2].resolve(true);
  await Promise.all([a, b, c]);
  assert.deepEqual(order, ['one', 'two hi', 'three true']);
});

test('prompt handles missing module, rejection, sync throw, and non-Promise return safely', async () => {
  const missing = sandbox(null);
  assert.equal(await missing.g.prompt('x', 'y'), null);
  assert.equal(missing.warnings.length, 1);
  assert.match(missing.warnings[0], /prompt\(\): .*no system dialogs/);

  const preview = { __bakeBakePreview: true, console: { warn: () => assert.fail('warned in the preview') } };
  installDialogs(preview);
  assert.equal(await preview.prompt('x'), null);

  const rejected = sandbox();
  const r = rejected.g.prompt('x');
  await tick();
  rejected.shown[0].reject(new Error('no window'));
  assert.equal(await r, null);
  assert.deepEqual(rejected.warnings, ['prompt(): no window; resolving as Cancel']);

  const thrown = sandbox({
    prompt: () => {
      throw new Error('sync boom');
    },
  });
  assert.equal(await thrown.g.prompt('x'), null);
  assert.deepEqual(thrown.warnings, ['prompt(): sync boom; resolving as Cancel']);

  const syncVal = sandbox({ prompt: () => 'direct' });
  assert.equal(await syncVal.g.prompt('x'), 'direct');
});
