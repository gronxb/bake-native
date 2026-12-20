import { resolveSignalTag } from './tags.js';
import { describe, expect, test } from 'vitest';
import {
  findElementById,
  findAutoFocus,
  findFirstFocusable,
  isAriaModalActive,
  isDisabledRec,
  isFocusableRec,
  isRecConnectedToRoot,
  labelControl,
} from './focus-tree.js';

function makeRec(type, props = {}, children = []) {
  const { tag: kind, customTypeId } = resolveSignalTag(type, props);
  const rec = {
    kind,
    customTypeId,
    type,
    props,
    children: [],
    parent: null,
    destroyed: false,
    hiddenState: false,
    popoverOpen: false,
  };
  for (const child of children) {
    child.parent = rec;
    rec.children.push(child);
  }
  return rec;
}

describe('focus-tree', () => {
  test('a modal excludes pending fields outside it and under hidden ancestors', () => {
    const field = () => ({ ...makeRec('TextInput', { autoFocus: true }), handle: {} });
    const outside = field();
    const hidden = field();
    const inside = field();
    const group = makeRec('View', {}, [hidden]);
    group.hiddenState = true;
    const modal = makeRec('View', {}, [group, inside]);
    makeRec('Root', {}, [outside, modal]);
    expect(findAutoFocus([outside, hidden, inside], modal)).toBe(inside);
  });

  test('isFocusableRec and isDisabledRec respect native focusable tags, disabled states, and tabIndex', () => {
    expect(isFocusableRec(makeRec('View', { role: 'button' }))).toBe(true);
    expect(isFocusableRec(makeRec('View', { role: 'button', disabled: true }))).toBe(false);
    expect(isFocusableRec(makeRec('View', { role: 'button', disabled: 'true' }))).toBe(false);
    expect(isFocusableRec(makeRec('View', { role: 'button', 'aria-disabled': 'true' }))).toBe(false);
    expect(isFocusableRec(makeRec('View', { role: 'button', tabIndex: -1 }))).toBe(false);
    expect(isFocusableRec(makeRec('View'))).toBe(false);
    expect(isFocusableRec(makeRec('View', { tabIndex: 0 }))).toBe(true);
    expect(isFocusableRec(makeRec('View', { tabindex: '2' }))).toBe(true);
    expect(isDisabledRec(makeRec('View', { role: 'button', disabled: true }))).toBe(true);
    expect(isDisabledRec(makeRec('View', { role: 'button', disabled: 'true' }))).toBe(true);
    expect(isDisabledRec(makeRec('View', { role: 'button' }))).toBe(false);
  });

  test('isRecConnectedToRoot and isAriaModalActive check ancestry, hiddenState, and popoverOpen', () => {
    const btn = makeRec('View', { role: 'button' });
    const modal = makeRec('View', { 'aria-modal': 'true', popover: 'auto' }, [btn]);
    const root = makeRec('Root', {}, [modal]);

    expect(isRecConnectedToRoot(btn, root)).toBe(true);
    expect(isAriaModalActive(modal, root)).toBe(false);

    modal.popoverOpen = true;
    expect(isAriaModalActive(modal, root)).toBe(true);

    modal.hiddenState = true;
    expect(isRecConnectedToRoot(btn, root)).toBe(false);
    expect(isAriaModalActive(modal, root)).toBe(false);
  });

  test('findFirstFocusable, labelControl, and findElementById traverse tree order', () => {
    const hiddenBtn = makeRec('View', { role: 'button' });
    hiddenBtn.hiddenState = true;
    const targetInput = makeRec('Custom', { id: 'agree', customTypeId: 10 });
    const label = makeRec('Text', { htmlFor: 'agree' }, [makeRec('Text')]);
    const container = makeRec('View', {}, [hiddenBtn, label, targetInput]);
    const root = makeRec('Root', {}, [container]);

    expect(findFirstFocusable(root)).toBe(targetInput);
    expect(findElementById(root, 'agree')).toBe(targetInput);
    expect(labelControl([label.children[0], label, container, root], root)).toBe(targetInput);
  });
});
