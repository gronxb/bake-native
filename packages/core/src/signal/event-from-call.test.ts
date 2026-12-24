import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

afterEach(() => vi.unstubAllGlobals());

// A renderer may not render in the middle of an effect, so core tells it which events a call of the app sent (#801).
test.each(['ios', 'android'])('%s: a scope says whether a call of the app sent its event', (platform) => {
  const bn: any = createMockHost();
  bn.platform = platform;
  vi.stubGlobal('__bn', bn);
  const session: any = createSignalSession(bn);
  const scopes: unknown[] = [];
  const heard: string[] = [];
  const root = {
    dispatchEvent: (id: number) => heard.push(id === 101 ? 'focus' : id === 102 ? 'blur' : 'click'),
    eventScope(priority: string, fn: () => void, fromCall?: boolean) {
      scopes.push([priority, fromCall]);
      fn();
    },
  };
  const element = (id: number) => ({ id });
  session.setHostContext(root, element);
  const listener = (id: number, type: string) => ({ id, event: { type }, priority: 'discrete' });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
        { op: 'event', id: 1, type: 'click', listener: listener(100, 'click') },
        { op: 'event', id: 1, type: 'focus', listener: listener(101, 'focus') },
        { op: 'event', id: 1, type: 'blur', listener: listener(102, 'blur') },
        { op: 'insert', parent: null, id: 1, before: null },
      ],
    },
    root,
    element,
  );
  const drain = () => scopes.splice(0);

  session.focus(1);
  session.blur(1);
  expect(heard.splice(0)).toEqual(['focus', 'blur']);
  expect(drain()).toEqual([
    ['discrete', true],
    ['discrete', true],
  ]);

  session.dispatchFromNative(root, element, null, bn.key(session.nodes.get(1).handle), 'press', 0, '');
  expect(heard).toEqual(['click']);
  const fromHost = drain() as [string, boolean][];
  expect(fromHost.length).toBeGreaterThan(0);
  expect(fromHost.every(([, fromCall]) => fromCall === false)).toBe(true);
});
