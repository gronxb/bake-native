import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  HANDLER_ANIMATION,
  HANDLER_BUTTON,
  HANDLER_LAYOUT,
  HANDLER_LOAD,
  HANDLER_PARENT_LAYOUT,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_TOUCH_ACTION_NONE,
  HANDLER_TRANSITION,
  HANDLER_WHEEL,
} from '@bake-native/core/host';
import {
  hasInteractiveNode,
  hasWheelNode,
  interactionWakeError,
  interactionWheelWarning,
  INTERACTIVE_HANDLERS,
} from '@bake-native/compiler';

const tree = (...children: object[]) => ({ children });

test('a baked tree is interactive only when a live node has a handler user input dispatches', () => {
  assert.equal(hasInteractiveNode(undefined), false);
  assert.equal(hasInteractiveNode(tree()), false);
  // These fire without input, are flags rather than events, or need a mouse (wheel).
  const layout = HANDLER_LAYOUT | HANDLER_PARENT_LAYOUT;
  const inert =
    layout | HANDLER_LOAD | HANDLER_ANIMATION | HANDLER_TRANSITION | HANDLER_TOUCH_ACTION_NONE | HANDLER_WHEEL;
  assert.equal(hasInteractiveNode(tree({ handlers: inert })), false);
  // A Pressable without a listener: a press gives it focus, but there is nothing to start the app for.
  assert.equal(hasInteractiveNode(tree({ handlers: HANDLER_BUTTON })), false);
  assert.equal(hasInteractiveNode(tree({ handlers: HANDLER_BUTTON | HANDLER_PRESS })), true);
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

test("'interaction' warns about every baked screen that listens to the wheel, next to another handler or not", () => {
  assert.equal(hasWheelNode(tree({ handlers: HANDLER_PRESS }, { handlers: HANDLER_SCROLL })), false);
  assert.equal(hasWheelNode(tree({ handlers: HANDLER_PRESS }, { children: [{ handlers: HANDLER_WHEEL }] })), true);
  assert.equal(hasWheelNode(tree({ removed: true, handlers: HANDLER_WHEEL })), false);
  assert.equal(interactionWheelWarning('windows', []), null);
  assert.equal(interactionWheelWarning('ios', ['']), null);
  assert.match(
    interactionWheelWarning('windows', ['', 'chart'])!,
    /onWheel on the first screen, screen 'chart' for windows does nothing until another input starts it\. Use resumable: true/,
  );
});
