import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  HANDLER_ANIMATION,
  HANDLER_LAYOUT,
  HANDLER_LOAD,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_TOUCH_ACTION_NONE,
  HANDLER_TRANSITION,
  HANDLER_WHEEL,
} from '@bake-native/core/host';
import { hasInteractiveNode, interactionWakeError, INTERACTIVE_HANDLERS } from '@bake-native/compiler';

const tree = (...children: object[]) => ({ children });

test('a baked tree is interactive only when a live node has a handler user input dispatches', () => {
  assert.equal(hasInteractiveNode(undefined), false);
  assert.equal(hasInteractiveNode(tree()), false);
  // These fire without input, are flags rather than events, or are dropped by frame.baked (wheel).
  const inert = HANDLER_LAYOUT | HANDLER_LOAD | HANDLER_ANIMATION | HANDLER_TRANSITION | HANDLER_TOUCH_ACTION_NONE | HANDLER_WHEEL;
  assert.equal(hasInteractiveNode(tree({ handlers: inert })), false);
  assert.equal(hasInteractiveNode(tree({ children: [{ children: [{ handlers: HANDLER_PRESS }] }] })), true);
  assert.equal(hasInteractiveNode(tree({ handlers: HANDLER_POINTER })), true);
  assert.equal(hasInteractiveNode(tree({ handlers: HANDLER_SCROLL })), true);
  assert.equal(hasInteractiveNode(tree({ removed: true, handlers: HANDLER_PRESS })), false);
  assert.ok(INTERACTIVE_HANDLERS & HANDLER_PRESS);
});

test("'interaction' names every inert baked screen and passes when there is none", () => {
  assert.equal(interactionWakeError('ios', []), null);
  assert.match(interactionWakeError('ios', [''])!.message, /the first screen for ios has no element with a press/);
  assert.match(interactionWakeError('mac', ['home', 'about'])!.message, /screen 'home', screen 'about' for mac/);
});
