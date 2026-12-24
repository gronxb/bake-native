import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { BUBBLING_EVENTS, EVENT_TO_MASK, MEDIA_EVENTS } from './event-types.js';

// A host sends an event only for a node with its bit. An event that an app can listen to and that has no bit is
// silent: that is how `onLayout` of a <View>, which listens to `parentlayout`, missed what the host changed (#901).

const NOT_SENT = 'no native host sends it, so there is nothing to ask for';
/** The events that need no bit, and why. */
const NO_BIT: Record<string, string> = {
  animationstart: NOT_SENT,
  animationiteration: NOT_SENT,
  transitionrun: NOT_SENT,
  transitionstart: NOT_SENT,
  transitioncancel: NOT_SENT,
  gotpointercapture: NOT_SENT,
  lostpointercapture: NOT_SENT,
  contextmenu: NOT_SENT,
};

const json = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));

/** The `event` of every attribute in native-support.json. */
function supported(value: unknown, found = new Set<string>()): Set<string> {
  if (value && typeof value === 'object')
    for (const [key, inner] of Object.entries(value))
      if (key === 'event' && typeof inner === 'string') found.add(inner);
      else supported(inner, found);
  return found;
}

const known = new Set<string>([
  ...json('../runtime-provides.json').events,
  ...supported(json('../native-support.json')),
  ...BUBBLING_EVENTS,
  ...MEDIA_EVENTS,
]);

test('every event an app can listen to has a handler bit, or a reason to need none', () => {
  expect(known.size).toBeGreaterThan(48);
  expect([...known].filter((name) => !EVENT_TO_MASK[name] && !NO_BIT[name])).toEqual([]);
});

test('the list of events without a bit names no other event', () => {
  expect(Object.keys(NO_BIT).filter((name) => EVENT_TO_MASK[name] || !known.has(name))).toEqual([]);
});
