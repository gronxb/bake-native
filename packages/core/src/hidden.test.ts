import assert from 'node:assert/strict';
import { test } from 'vitest';
import { hiddenAttribute, hiddenValueError } from './hidden.js';
import { unusedPropIssue } from './markup-support.js';

test('true, "" and "hidden" hide, as the attribute does in HTML', () => {
  for (const value of [true, '', 'hidden']) {
    assert.equal(hiddenAttribute(value), true);
    assert.equal(hiddenValueError(value), undefined);
  }
  for (const value of [false, null, undefined]) {
    assert.equal(hiddenAttribute(value), undefined);
    assert.equal(hiddenValueError(value), undefined);
  }
});

test('any other value is refused and hides nothing', () => {
  for (const value of ['until-found', 'false', 'yes', 0, 1, {}]) {
    assert.equal(hiddenAttribute(value), undefined);
    assert.match(hiddenValueError(value)!, /^hidden/);
  }
  assert.match(hiddenValueError('until-found')!, /find in page/);
});

test('a component without `hidden` says what to use instead', () => {
  for (const name of ['Modal', 'Overlay']) assert.match(unusedPropIssue(name, 'hidden')!.message, /visible/);
  for (const name of ['CustomView', 'Chart', 'WebView', 'KeyboardAwareScrollView', 'KeyboardToolbar'])
    assert.match(unusedPropIssue(name, 'hidden')!.message, /<View hidden>/);
  for (const name of ['View', 'Text', 'ScrollView', 'Switch'])
    assert.equal(unusedPropIssue(name, 'hidden'), undefined);
});
