// The judge of the accessibility trees on the hosts: a control that reports another role, or that is not in
// the platform's tree, fails. The iOS side starts at the snapshot, so the element types are part of the test.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { iosLines } from './a11y-hosts-mobile.ts';
import { compare, expectedLines } from './a11y-hosts.ts';

const page = (...children: object[]) => ({ role: 'document', children });

/** What XCUITest reports for each control of the UIKit host: its element type, and the role in the value where
 *  UIKit has no trait for it (`BakeControlViews.swift`, `BakeHostControls.swift`, `BakeA11yMapping.swift`). */
const IOS: Record<string, readonly { type: string; value?: string }[]> = {
  textbox: [{ type: 'TextField' }, { type: 'SecureTextField' }, { type: 'TextView' }],
  searchbox: [{ type: 'TextField' }, { type: 'SearchField' }],
  spinbutton: [{ type: 'TextField' }],
  checkbox: [{ type: 'Other', value: 'checkbox, checked' }],
  radio: [{ type: 'Other', value: 'radio button, unchecked' }],
  // `<Switch>` is a UISwitch, an element with role="switch" a button.
  switch: [{ type: 'Switch' }, { type: 'Button' }],
  slider: [{ type: 'Slider' }],
  combobox: [{ type: 'Button' }],
  progressbar: [{ type: 'ProgressIndicator' }, { type: 'ActivityIndicator' }],
  meter: [{ type: 'ProgressIndicator' }],
  date: [{ type: 'DatePicker' }],
  time: [{ type: 'DatePicker' }],
  datetime: [{ type: 'DatePicker' }],
  color: [{ type: 'ColorWell' }],
};

/** Whether the judge accepts an element with this type and value for a control with this ARIA role. */
function iosAccepts(role: string, { type, value }: { type: string; value?: string }): boolean {
  const actual = iosLines([
    { role: 'BakeNativeKit.BakeNativeUIView', depth: 1 },
    { role: 'UIView', depth: 2, label: 'Name', type, value },
  ]);
  return compare(expectedLines(page({ role, name: 'Name' }), 'ios'), actual, 'ios').ok;
}

test('iOS: every control passes with the element its host makes, and with no other', () => {
  const all = [
    ...new Map(
      Object.values(IOS)
        .flat()
        .map((element) => [JSON.stringify(element), element]),
    ).values(),
  ];
  // Element types that mean the same control.
  const same = [
    ['TextField', 'SecureTextField', 'TextView', 'SearchField'],
    ['ProgressIndicator', 'ActivityIndicator'],
  ];
  const kind = ({ type, value }: { type: string; value?: string }) =>
    value?.split(',')[0] ?? same.find((types) => types.includes(type))?.[0] ?? type;
  const wrong: string[] = [];
  for (const [role, own] of Object.entries(IOS)) {
    for (const element of all) {
      const right = own.some((one) => kind(one) === kind(element));
      if (iosAccepts(role, element) !== right)
        wrong.push(`${role} as ${kind(element)}: ${right ? 'refused' : 'accepted'}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('iOS: a control that is not in the snapshot fails', () => {
  for (const role of Object.keys(IOS)) {
    const actual = iosLines([{ role: 'BakeNativeKit.BakeNativeUIView', depth: 1 }]);
    const { ok, diff } = compare(expectedLines(page({ role, name: 'Name' }), 'ios'), actual, 'ios');
    assert.equal(ok, false, role);
    assert.match(diff[0]!, /^- /);
  }
});

test('iOS: an element of any known type that the page does not have fails', () => {
  const types = [...Object.values(IOS).flat(), { type: 'CheckBox' }, { type: 'PopUpButton' }, { type: 'Stepper' }];
  for (const element of types) {
    const actual = iosLines([
      { role: 'BakeNativeKit.BakeNativeUIView', depth: 1 },
      { role: 'UIView', depth: 2, label: 'Extra', ...element },
    ]);
    assert.equal(compare([], actual, 'ios').ok, false, JSON.stringify(element));
  }
});

test('Android: a control may be missing only when the host says that it is off the screen', () => {
  const root = page(
    { id: 1, role: 'button', name: 'Add' },
    { id: 2, role: 'checkbox', name: 'Done' },
    { id: 3, role: 'slider', name: 'Volume' },
  );
  const line = (role: string, name: string) => ({ depth: 0, role, name });
  const button = line('Button', 'Add');
  const both = [button, line('CheckBox', 'Done'), line('SeekBar', 'Volume')];
  const judge = (visible: Map<number, boolean> | undefined, actual: object[]) =>
    compare(expectedLines(root, 'android', visible), actual, 'android');
  for (const visible of [
    undefined,
    new Map(),
    new Map([[1, true]]),
    new Map([
      [1, true],
      [2, true],
      [3, true],
    ]),
  ]) {
    assert.equal(judge(visible, both).ok, true);
    // The host does not know the control, or says it is visible: it has to be there.
    const { ok, diff } = judge(visible, [button]);
    assert.equal(ok, false);
    assert.deepEqual(diff, ['  Button "Add"', '- CheckBox "Done"', '- SeekBar "Volume"']);
  }
  const offscreen = new Map([
    [1, true],
    [2, false],
    [3, false],
  ]);
  assert.equal(judge(offscreen, [button]).ok, true);
  assert.equal(judge(offscreen, both).ok, false);
});
