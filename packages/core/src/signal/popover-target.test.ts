import { popoverRecord } from './focus-tree.js';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isPopoverInvoker, popoverInvocation } from './popover-target.js';

type Rec = { id: number; type: string; props: Record<string, unknown>; popoverOpen?: boolean };

const menu = (open = false): Rec => ({
  id: 9,
  type: 'View',
  props: { id: 'menu', popover: 'auto' },
  popoverOpen: open,
});
const button = (props: Record<string, unknown>): Rec => ({
  id: 2,
  type: 'View',
  props: { role: 'button', type: 'button', ...props },
});
const page: Rec = { id: 1, type: 'View', props: {} };
const icon: Rec = { id: 3, type: 'Text', props: {} };

function invoke(path: Rec[], target = menu()) {
  const found = popoverInvocation(path.map(popoverRecord), (id: string) =>
    id === target.props.id ? target : undefined,
  );
  return found && { target: found.target.id, source: found.source.id, force: found.force };
}

test('a popovertarget button toggles its popover, as its source, from a press anywhere inside it', () => {
  const trigger = button({ popoverTarget: 'menu' });
  assert.deepEqual(invoke([icon, trigger, page]), { target: 9, source: 2, force: true });
  assert.deepEqual(invoke([trigger, page], menu(true)), { target: 9, source: 2, force: false });
  // The lowercase attribute, and a View using accessibilityRole.
  assert.deepEqual(invoke([button({ popovertarget: 'menu' })]), { target: 9, source: 2, force: true });
  const input: Rec = { id: 4, type: 'View', props: { accessibilityRole: 'button', popovertarget: 'menu' } };
  assert.deepEqual(invoke([input]), { target: 9, source: 4, force: true });
});

test('popovertargetaction show and hide only open and only close', () => {
  const show = button({ popoverTarget: 'menu', popoverTargetAction: 'show' });
  const hide = button({ popovertarget: 'menu', popovertargetaction: 'hide' });
  assert.deepEqual(invoke([show]), { target: 9, source: 2, force: true });
  assert.equal(invoke([show], menu(true)), null);
  assert.deepEqual(invoke([hide], menu(true)), { target: 9, source: 2, force: false });
  assert.equal(invoke([hide]), null);
});

test('nothing is invoked without a button, a popover by that id, or when the button is disabled or submits a form', () => {
  assert.equal(invoke([icon, page]), null);
  assert.equal(invoke([button({})]), null);
  assert.equal(invoke([button({ popoverTarget: 'other' })]), null);
  assert.equal(invoke([button({ popoverTarget: 'menu' })], { id: 9, type: 'View', props: { id: 'menu' } }), null);
  assert.equal(invoke([button({ popoverTarget: 'menu', disabled: true })]), null);
  const form: Rec = { id: 5, type: 'View', props: { role: 'form' } };
  assert.equal(invoke([button({ popoverTarget: 'menu', type: undefined }), form]), null);
  assert.equal(invoke([button({ popoverTarget: 'menu', type: 'submit', form: 'f' })]), null);
  // A plain button in a form still invokes.
  assert.deepEqual(invoke([button({ popoverTarget: 'menu' }), form]), { target: 9, source: 2, force: true });
});

test('only buttons that name a popover hear presses for it', () => {
  assert.equal(isPopoverInvoker(popoverRecord(button({ popoverTarget: 'menu' }))), true);
  assert.equal(isPopoverInvoker(popoverRecord(button({}))), false);
  assert.equal(isPopoverInvoker({ id: 1, type: 'View', props: { popoverTarget: 'menu' } }), false);
  assert.equal(isPopoverInvoker({ id: 1, type: 'TextInput', props: { type: 'text', popovertarget: 'menu' } }), false);
});
