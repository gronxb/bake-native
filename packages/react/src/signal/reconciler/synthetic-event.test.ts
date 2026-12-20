import assert from 'node:assert/strict';
import { test } from 'vitest';
import { CUSTOM_TYPE, TAG_ID } from '@bake-native/core/host';
import { createInitialMeta } from './state.js';
import {
  applyEventTargetMeta,
  buildEventPath,
  createSyntheticEvent,
  isCheckboxMeta,
  parseEventExtra,
  resolveEventCancelable,
  resolveKeyEventDetails,
  unpackListBindPayload,
} from './synthetic-event.js';

test('parseEventExtra and unpackListBindPayload decode object, JSON string, and packed list indices', () => {
  const obj = { x: 1 };
  assert.equal(parseEventExtra(obj), obj);
  assert.deepEqual(parseEventExtra('{"key":"Enter"}'), { key: 'Enter' });
  assert.equal(parseEventExtra('plain text'), null);
  assert.equal(parseEventExtra('{bad json'), null);
  assert.equal(parseEventExtra(null), null);

  assert.deepEqual(unpackListBindPayload(3 * 16777216 + 42), { slotIdx: 3, rowPos: 42 });
  assert.deepEqual(unpackListBindPayload(0), { slotIdx: 0, rowPos: 0 });
});

test('isCheckboxMeta distinguishes Switch and checkbox input from text inputs', () => {
  const sw = createInitialMeta();
  sw.kind = TAG_ID.Switch;
  assert.equal(isCheckboxMeta(sw), true);

  const cb = createInitialMeta();
  cb.kind = TAG_ID.Custom;
  cb.customType = CUSTOM_TYPE.Checkbox;
  assert.equal(isCheckboxMeta(cb), true);

  const text = createInitialMeta();
  text.kind = TAG_ID.TextInput;
  text.attrs.set('type', 'text');
  assert.equal(isCheckboxMeta(text), false);
  assert.equal(isCheckboxMeta(null), false);
});

test('resolveKeyEventDetails maps named keys, ASCII characters, and explicit payload codes', () => {
  assert.deepEqual(resolveKeyEventDetails({ key: 'Enter', code: 'NumpadEnter', keyCode: 13 }, 0, null), {
    keyStr: 'Enter',
    codeStr: 'NumpadEnter',
    keyCodeNum: 13,
  });
  assert.deepEqual(resolveKeyEventDetails(null, 0, 'Escape'), {
    keyStr: 'Escape',
    codeStr: 'Escape',
    keyCodeNum: 27,
  });
  assert.deepEqual(resolveKeyEventDetails(null, 0, 'Tab'), { keyStr: 'Tab', codeStr: 'Tab', keyCodeNum: 9 });
  assert.deepEqual(resolveKeyEventDetails(null, 0, 'Backspace'), {
    keyStr: 'Backspace',
    codeStr: 'Backspace',
    keyCodeNum: 8,
  });
  assert.deepEqual(resolveKeyEventDetails(null, 0, 'A'), { keyStr: 'A', codeStr: 'A', keyCodeNum: 65 });
  assert.deepEqual(resolveKeyEventDetails(null, 38, 'ArrowUp'), {
    keyStr: 'ArrowUp',
    codeStr: 'ArrowUp',
    keyCodeNum: 38,
  });
});

test('applyEventTargetMeta updates input, checkbox change, scroll, dialog dismiss, and popover toggle state', () => {
  const inputMeta = createInitialMeta();
  applyEventTargetMeta({
    evType: 'input',
    targetMeta: inputMeta,
    isCheckbox: false,
    isInputJson: true,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: { value: 'typed', inputType: 'insertText' },
    payload: 0,
    extra: null,
  });
  assert.equal(inputMeta.value, 'typed');

  const cbMeta = createInitialMeta();
  applyEventTargetMeta({
    evType: 'change',
    targetMeta: cbMeta,
    isCheckbox: true,
    isInputJson: false,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: null,
    payload: 0,
    extra: 'false',
  });
  assert.equal(cbMeta.checked, false);

  const scrollMeta = createInitialMeta();
  applyEventTargetMeta({
    evType: 'scroll',
    targetMeta: scrollMeta,
    isCheckbox: false,
    isInputJson: false,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: { x: 12, y: 88 },
    payload: 0,
    extra: null,
  });
  assert.equal(scrollMeta.scrollLeft, 12);
  assert.equal(scrollMeta.scrollTop, 88);

  const dialogMeta = createInitialMeta();
  dialogMeta.tagName = 'dialog';
  dialogMeta.modalOpen = true;
  dialogMeta.attrs.set('open', true);
  applyEventTargetMeta({
    evType: 'dismiss',
    targetMeta: dialogMeta,
    isCheckbox: false,
    isInputJson: false,
    isDialogDismiss: true,
    isPopoverDismiss: false,
    parsed: null,
    payload: 0,
    extra: null,
  });
  assert.equal(dialogMeta.modalOpen, false);
  assert.equal(dialogMeta.attrs.has('open'), false);

  const popMeta = createInitialMeta();
  popMeta.popoverOpen = false;
  const toggleRes = applyEventTargetMeta({
    evType: 'toggle',
    targetMeta: popMeta,
    isCheckbox: false,
    isInputJson: false,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: null,
    payload: 0,
    extra: '',
  });
  assert.equal(toggleRes.toggleNewState, 'open');
  assert.equal(toggleRes.toggleOldState, 'closed');
  assert.equal(popMeta.popoverOpen, true);
});

test('buildEventPath walks ancestors only for bubbling events', () => {
  const root = { id: 'root' };
  const parent = { id: 'parent' };
  const child = { id: 'child' };
  const parentOf = new WeakMap<any, any>([
    [child, parent],
    [parent, root],
  ]);

  assert.deepEqual(buildEventPath(child, 'click', parentOf), [child, parent, root]);
  assert.deepEqual(buildEventPath(child, 'scroll', parentOf), [child]);
  assert.deepEqual(buildEventPath(null, 'click', parentOf), []);
});

test('resolveEventCancelable and createSyntheticEvent enforce cancelable, preventDefault, and event payloads', () => {
  assert.equal(resolveEventCancelable('keydown', 'keydown', false, null), true);
  assert.equal(resolveEventCancelable('keyup', 'keyup', false, null), false);
  assert.equal(resolveEventCancelable('input', 'input', false, null), false);
  assert.equal(resolveEventCancelable('beforeinput', 'beforeinput', false, { cancelable: false }), false);
  assert.equal(resolveEventCancelable('beforeinput', 'beforeinput', false, {}), true);
  assert.equal(resolveEventCancelable('dismiss', 'close', false, null), false);

  // Non-cancelable event ignores preventDefault()
  const inputMeta = createInitialMeta();
  inputMeta.value = 'abc';
  const inputSynthetic = createSyntheticEvent({
    rawType: 'input',
    evType: 'input',
    targetEl: { id: 't' },
    targetMeta: inputMeta,
    isCheckbox: false,
    isInputJson: true,
    isCompositionEvent: false,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: { value: 'abc', inputType: 'insertText', data: 'c', isComposing: false },
    payload: 0,
    extra: null,
    metaDetails: {
      keyStr: '',
      codeStr: '',
      keyCodeNum: 0,
      toggleNewState: undefined,
      toggleOldState: undefined,
      rawChangeVal: undefined,
    },
    now: () => 1234,
  });
  inputSynthetic.ev.preventDefault();
  assert.equal(inputSynthetic.ev.defaultPrevented, false);
  assert.equal(inputSynthetic.ev.inputType, 'insertText');
  assert.equal(inputSynthetic.ev.data, 'c');
  assert.equal(inputSynthetic.ev.timeStamp, 1234);

  // Pointer event preserves protected fields even if parsed payload attempts to override them
  const targetEl = { id: 'btn' };
  const ptr = createSyntheticEvent({
    rawType: 'pointerdown',
    evType: 'pointerdown',
    targetEl,
    targetMeta: createInitialMeta(),
    isCheckbox: false,
    isInputJson: false,
    isCompositionEvent: false,
    isDialogDismiss: false,
    isPopoverDismiss: false,
    parsed: { pointerId: 2, clientX: 50, type: 'spoofed', target: null },
    payload: 0,
    extra: null,
    metaDetails: {
      keyStr: '',
      codeStr: '',
      keyCodeNum: 0,
      toggleNewState: undefined,
      toggleOldState: undefined,
      rawChangeVal: undefined,
    },
    now: () => 999,
  });
  assert.equal(ptr.ev.type, 'pointerdown');
  assert.equal(ptr.ev.target, targetEl);
  assert.equal(ptr.ev.currentTarget, targetEl);
  assert.equal((ptr.ev as any).clientX, 50);
  ptr.ev.preventDefault();
  assert.equal(ptr.ev.defaultPrevented, true);
  ptr.ev.stopImmediatePropagation();
  assert.equal(ptr.control.propagationStopped, true);
  assert.equal(ptr.control.immediateStopped, true);
});

test('createSyntheticEvent extracts transitionend and animationend names and elapsedTime from string, object, and JSON payloads', () => {
  const emptyMeta = {
    keyStr: '',
    codeStr: '',
    keyCodeNum: 0,
    toggleNewState: undefined,
    toggleOldState: undefined,
    rawChangeVal: undefined,
  };
  const make = (evType: 'transitionend' | 'animationend', payload: number, extra: any) =>
    createSyntheticEvent({
      rawType: evType,
      evType,
      targetEl: { id: 'panel' },
      targetMeta: createInitialMeta(),
      isCheckbox: false,
      isInputJson: false,
      isCompositionEvent: false,
      isDialogDismiss: false,
      isPopoverDismiss: false,
      parsed: parseEventExtra(extra),
      payload,
      extra,
      metaDetails: emptyMeta,
      now: () => 500,
    }).ev;

  // Android / GPUI plain string extra
  const trStr = make('transitionend', 600, 'height');
  assert.equal(trStr.propertyName, 'height');
  assert.equal(trStr.elapsedTime, 0.6);
  assert.deepEqual(trStr.nativeEvent, { propertyName: 'height', elapsedTime: 0.6 });

  // iOS UIKit dictionary object extra
  const trObj = make('transitionend', 600, { propertyName: 'height', elapsedTime: 0.6 });
  assert.equal(trObj.propertyName, 'height');
  assert.equal(trObj.elapsedTime, 0.6);
  assert.deepEqual(trObj.nativeEvent, { propertyName: 'height', elapsedTime: 0.6 });

  // JSON string extra
  const trJson = make('transitionend', 0, '{"propertyName":"opacity","elapsedTime":0.25}');
  assert.equal(trJson.propertyName, 'opacity');
  assert.equal(trJson.elapsedTime, 0.25);

  // animationend string & object payloads
  const animStr = make('animationend', 200, 'exit');
  assert.equal(animStr.animationName, 'exit');
  assert.equal(animStr.elapsedTime, 0.2);

  const animObj = make('animationend', 200, { animationName: 'fadeOutBox', elapsedTime: 0.12 });
  assert.equal(animObj.animationName, 'fadeOutBox');
  assert.equal(animObj.elapsedTime, 0.12);
  assert.deepEqual(animObj.nativeEvent, { animationName: 'fadeOutBox', elapsedTime: 0.12 });

  // Missing / non-matching extra falls back safely to empty string
  const trNull = make('transitionend', 0, null);
  assert.equal(trNull.propertyName, '');
  assert.equal(trNull.elapsedTime, 0);
});
