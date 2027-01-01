// node --test tests/event-current-target        (also run by tools/check.ts; runs on macOS and Windows)
//
// `event.currentTarget` on native targets, for the events the core sends to one listener (input,
// change, scroll, submit: `__bakeDispatch`) and for the ones it propagates (focus, keys:
// `__bakeDispatchEvent`). The apps (react/src/App.tsx; octane/src/App.tsrx) check each event
// in their handlers and show the result. Built for a native target and mounted with a stub host, as every native host
// runs it: the core's payloads go in as the hosts' runtime hands them to the bundle.
//   - while a handler runs, currentTarget is its element: the target itself, or the ancestor a
//     focus or key event bubbled to (whose target stays the field)
//   - once dispatch is over, currentTarget is null
// tests/e2e/scenarios/event-targets drives the same app on each host.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import * as bakeCore from '../../packages/cli/dist/internal.js';
const { defaultHermesc, nativeTool } = bakeCore as any;

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

/** Why a native build cannot run here, or null. */
function nativeUnavailable() {
  const hermesc = defaultHermesc();
  if (!hermesc || !existsSync(hermesc)) return 'hermesc is not built (pnpm hermes, or BAKE_HERMESC)';
  try {
    nativeTool('bake-css-lint');
  } catch (e) {
    return `bake-css-lint is unavailable: ${String(e.message).split('\n')[0]}`;
  }
  return null;
}

/** Builds `app` for a native target and mounts its bundle with a stub host. */
function mountApp(app) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-event-current-target-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
    cpSync(join(here, app, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(here, app, 'package.json'), join(dir, 'package.json'));
    const built = spawnSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'windows', '--json'], {
      encoding: 'utf8',
    });
    assert.equal(built.status, 0, built.stderr + built.stdout.slice(0, 2000));
    const commands = [];
    const done = [];
    // The host fires the timers the bundle asks for (React schedules a render outside an event).
    const context = createContext({
      __host: {
        post(channel, json) {
          if (channel === 'batch') commands.push(...JSON.parse(json).commands);
          else if (channel === 'eventDone') done.push(JSON.parse(json));
          else if (channel === 'timer') {
            const { id, ms } = JSON.parse(json);
            setTimeout(() => context.__bakeTimer(id, 0), ms);
          }
        },
      },
      console,
      queueMicrotask,
      Math,
      Date,
      JSON,
      Intl,
      performance: { now: () => 0 },
    });
    context.globalThis = context;
    // Register the emitted JS factories before the entry runs. This host exercises
    // post(), so installing a fake JSI bridge for evalChunk would change the driver.
    const chunks = join(dir, 'dist/windows/chunks');
    if (existsSync(chunks)) {
      Object.defineProperty(context, '__bnChunk', {
        configurable: true,
        set(registry) {
          Object.defineProperty(context, '__bnChunk', { value: registry, writable: true });
          for (const filename of readdirSync(chunks)) {
            if (filename.endsWith('.js'))
              runInContext(readFileSync(join(chunks, filename), 'utf8'), context, { filename });
          }
        },
      });
    }
    runInContext(readFileSync(join(dir, 'dist/windows/app.js'), 'utf8'), context, { filename: 'app.js' });
    return { context, commands, done };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The node of `testid`, its listener of `type`, and the text each node shows now. */
function tree(commands) {
  const props = new Map();
  const listeners = new Map();
  const parent = new Map();
  for (const c of commands) {
    if (c.op === 'create') props.set(c.id, { ...c.props });
    else if (c.op === 'update') Object.assign(props.get(c.id) ?? {}, c.props);
    else if (c.op === 'insert') parent.set(c.id, c.parent);
    else if (c.op === 'event') listeners.set(`${c.id}:${c.type}`, c.listener?.id ?? null);
    else if (c.op === 'mount-template-run') {
      // Octane's rows of one template: each run's nodes with their bound values.
      const program = c.program.nodes;
      const slots = c.values.length / c.count;
      for (let run = 0; run < c.count; run++) {
        const first = c.firstId + run * program.length;
        program.forEach((n, i) => {
          const own = { ...n.props };
          for (const b of n.bindings ?? []) own[b.name] = c.values[run * slots + b.valueIndex];
          props.set(first + i, own);
          parent.set(first + i, n.parent < 0 ? c.parent : first + n.parent);
        });
      }
    }
  }
  const node = (testid) => {
    // The control inside Octane's Picker has its label only.
    const label = testid === 'select' ? 'Pick' : undefined;
    const found =
      [...props].find(([, p]) => p['data-testid'] === testid) ??
      [...props].find(([, p]) => label && p['aria-label'] === label);
    assert.ok(found, `no element with data-testid="${testid}"`);
    return found[0];
  };
  const listener = (testid, type) => {
    const id = listeners.get(`${node(testid)}:${type}`);
    assert.ok(id != null, `${testid} has no ${type} listener`);
    return id;
  };
  // A check's text: its text child's value.
  const text = (testid) => {
    const id = node(testid);
    return [...props]
      .filter(([child]) => parent.get(child) === id)
      .map(([, p]) => p.value ?? '')
      .join('');
  };
  const has = (testid, type) => listeners.get(`${node(testid)}:${type}`) != null;
  return { node, listener, has, text };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

/**
 * Builds and mounts `app`, sends it the events, and returns each check's text. Events the core
 * sends to one listener go with the payloads of bake-core events.rs and the runtime's scroll
 * record (core_document.rs); focus and keydown propagate as the core's path (input.rs `path`):
 * the field's own listener at the target, then the form's in the bubble phase.
 */
async function drive(app, names) {
  const { context, commands, done } = mountApp(app);
  await settle();
  const { node, listener, has } = tree(commands);
  const single: Array<[string, string, Record<string, any>]> = [
    ['field', 'input', { type: 'input', value: 'a', target: { value: 'a' }, isComposing: false }],
    ['check', 'change', { type: 'change', value: 'on', checked: true, target: { value: 'on', checked: true } }],
    ['select', 'change', { type: 'change', value: 'b', target: { value: 'b', selectedIndex: 1 } }],
    [
      'list',
      'scroll',
      { type: 'scroll', target: { scrollLeft: 0, scrollTop: 40, clientWidth: 300, clientHeight: 96 } },
    ],
    // A text field's commit with no onChange goes to its onSubmit.
    ['commit', 'submit', { type: 'change', value: 'sent', target: { value: 'sent' } }],
  ];
  for (const [testid, type, payload] of single) {
    // What an Octane handler that gets only a value reads.
    context.sentEvent = payload;
    context.__bakeDispatch(listener(testid, type), payload);
    // The payload is the event object: its currentTarget is null once dispatch is over.
    assert.equal(payload.currentTarget, null, `${app}: ${testid} ${type}: currentTarget after dispatch`);
    await settle();
  }
  const field = node('field');
  const form = node('form');
  let token = 0;
  for (const [type, fields] of [
    ['focus', {}],
    ['keydown', { key: 'a', code: 'KeyA', keyCode: 65, which: 65, target: { value: 'a' } }],
  ] as Array<[string, Record<string, any>]>) {
    const deliveries = [];
    if (has('field', type)) deliveries.push([listener('field', type), field, 2]);
    deliveries.push([listener('form', type), form, 3]);
    context.__bakeDispatchEvent({
      token: ++token,
      type,
      target: field,
      related: null,
      payload: { type, bubbles: true, cancelable: type === 'keydown', ...fields },
      deliveries,
    });
    await settle();
  }
  assert.equal(done.length, 2, 'each propagated event reports its outcome');
  const { text } = tree(commands);
  return names.map((n) => text('check-' + n));
}

test('React handlers see their element as currentTarget, at the target and from an ancestor, and null after dispatch', async (t) => {
  const why = nativeUnavailable();
  if (why) {
    t.skip(why);
    return;
  }
  const checks = ['input', 'change', 'select', 'scroll', 'submit', 'focus', 'focus-parent', 'key', 'key-parent'];
  assert.deepEqual(
    await drive('react', checks),
    checks.map((n) => n + ' ok'),
  );
});

test('Octane handlers see their element as currentTarget, at the target and from an ancestor, and null after dispatch', async (t) => {
  const why = nativeUnavailable();
  if (why) {
    t.skip(why);
    return;
  }
  const checks = ['input', 'change', 'select', 'scroll', 'submit', 'focus-parent', 'key-parent'];
  assert.deepEqual(
    await drive('octane', checks),
    checks.map((n) => n + ' ok'),
  );
});
