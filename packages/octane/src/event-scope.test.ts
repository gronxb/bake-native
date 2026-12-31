import { expect, test } from 'vitest';
import { createEventScope } from './event-scope.js';

function record() {
  const opened: string[] = [];
  const scope = createEventScope((priority: string, fn: () => unknown) => {
    opened.push(priority);
    return fn();
  });
  return { opened, scope };
}

test('an event from the host keeps its priority, and one from a call of the app gets default', () => {
  const { opened, scope } = record();
  expect(scope('discrete', () => 'host')).toBe('host');
  expect(scope('continuous', () => 'move')).toBe('move');
  expect(scope('discrete', () => 'call', true)).toBe('call');
  expect(opened).toEqual(['discrete', 'continuous', 'default']);
});

test('a scope inside an open one keeps the priority of the open one', () => {
  const { opened, scope } = record();
  scope('discrete', () => scope('discrete', () => scope('discrete', () => {}, true), true));
  scope('discrete', () => scope('discrete', () => {}), true);
  expect(opened).toEqual(['discrete', 'discrete', 'discrete', 'default', 'default']);
});

test('a scope that throws is closed again', () => {
  const { opened, scope } = record();
  const fail = () => {
    throw new Error('handler');
  };
  expect(() => scope('discrete', fail)).toThrow('handler');
  scope('discrete', () => expect(() => scope('discrete', fail, true)).toThrow('handler'));
  scope('discrete', () => {}, true);
  expect(opened).toEqual(['discrete', 'discrete', 'discrete', 'default']);
});

test('what Octane does at the end of a scope is outside of it', () => {
  const opened: string[] = [];
  let after: (() => void) | null = null;
  const scope = createEventScope((priority: string, fn: () => unknown) => {
    opened.push(priority);
    const result = fn();
    const work = after;
    after = null;
    work?.();
    return result;
  });
  after = () => scope('discrete', () => {}, true);
  scope('discrete', () => {});
  expect(opened).toEqual(['discrete', 'default']);
});
