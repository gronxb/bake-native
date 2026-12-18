import { describe, expect, test } from 'vitest';
import {
  findElementById,
  findFirstFocusable,
  isAriaModalActive,
  isDisabledRec,
  isFocusableRec,
  isRecConnectedToRoot,
  labelControl,
} from './focus-tree.js';

function makeRec(type, props = {}, children = []) {
  const rec = { type, props, children: [], parent: null, destroyed: false, hiddenState: false, popoverOpen: false };
  for (const child of children) {
    child.parent = rec;
    rec.children.push(child);
  }
  return rec;
}

describe('focus-tree', () => {
  test('isFocusableRec and isDisabledRec respect native focusable tags, disabled states, and tabIndex', () => {
    expect(isFocusableRec(makeRec('button'))).toBe(true);
    expect(isFocusableRec(makeRec('button', { disabled: true }))).toBe(false);
    expect(isFocusableRec(makeRec('button', { disabled: 'true' }))).toBe(false);
    expect(isFocusableRec(makeRec('button', { 'aria-disabled': 'true' }))).toBe(false);
    expect(isFocusableRec(makeRec('button', { tabIndex: -1 }))).toBe(false);
    expect(isFocusableRec(makeRec('div'))).toBe(false);
    expect(isFocusableRec(makeRec('div', { tabIndex: 0 }))).toBe(true);
    expect(isFocusableRec(makeRec('div', { tabindex: '2' }))).toBe(true);
    expect(isDisabledRec(makeRec('button', { disabled: true }))).toBe(true);
    expect(isDisabledRec(makeRec('button', { disabled: 'true' }))).toBe(true);
    expect(isDisabledRec(makeRec('button'))).toBe(false);
  });

  test('isRecConnectedToRoot and isAriaModalActive check ancestry, hiddenState, and popoverOpen', () => {
    const btn = makeRec('button');
    const modal = makeRec('div', { 'aria-modal': 'true', popover: 'auto' }, [btn]);
    const root = makeRec('root', {}, [modal]);

    expect(isRecConnectedToRoot(btn, root)).toBe(true);
    expect(isAriaModalActive(modal, root)).toBe(false);

    modal.popoverOpen = true;
    expect(isAriaModalActive(modal, root)).toBe(true);

    modal.hiddenState = true;
    expect(isRecConnectedToRoot(btn, root)).toBe(false);
    expect(isAriaModalActive(modal, root)).toBe(false);
  });

  test('findFirstFocusable, labelControl, and findElementById traverse tree order', () => {
    const hiddenBtn = makeRec('button');
    hiddenBtn.hiddenState = true;
    const targetInput = makeRec('input', { id: 'agree', type: 'checkbox' });
    const label = makeRec('label', { htmlFor: 'agree' }, [makeRec('span')]);
    const container = makeRec('div', {}, [hiddenBtn, label, targetInput]);
    const root = makeRec('root', {}, [container]);

    expect(findFirstFocusable(root)).toBe(targetInput);
    expect(findElementById(root, 'agree')).toBe(targetInput);
    expect(labelControl([label.children[0], label, container, root], root)).toBe(targetInput);
  });
});
