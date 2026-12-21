// parity5 / a11y parity: one screen with the widgets and ARIA the core's semantic tree
// supports, so the web-vs-core role / name check (a11y.ts) and the UI Automation test
// (tests/e2e/a11y/windows.e2e.ts) cover them: labelled fields, a labelled checkbox, search, select, range, an ARIA
// range with its own bounds and value text, tabs,
// a toggle button with a description, a disclosure button, a polite live region in a box with a
// test id (an element group of its own on every host), a list.
// Built only into the app-a11y variant (tests/e2e/parity5/variants.ts), which shows it first.
import { Picker } from '@bake-native/octane/ui';
import { useState } from 'octane';

export function A11y() @{
  const [remember, setRemember] = useState(false);
  const [size, setSize] = useState('s');
  const [count, setCount] = useState(0);
  const [tab, setTab] = useState('one');
  const [open, setOpen] = useState(false);
  const [bold, setBold] = useState(false);
  <view accessibilityRole="main" class="demo a11y-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Accessibility</text>
    <view class="a11y-group" aria-labelledby="a11y-form-title">
      <text accessibilityRole="heading" aria-level={3} id="a11y-form-title" class="a11y-sub">Form</text>
      <text id="a11y-email-label">Email</text>
      <input class="a11y-field" aria-labelledby="a11y-email-label" testID="email" placeholder="you@example.com" />
      <view class="a11y-row"><switch accessibilityRole="checkbox" accessibilityLabel="Remember me" value={remember} testID="remember" onValueChange={setRemember} />{' Remember me'}</view>
      <input class="a11y-field" accessibilityRole="searchbox" placeholder="Search tasks" testID="search" />
      <Picker appearance="native" accessibilityLabel="Size" testID="size" selectedValue={size} onValueChange={setSize}>
        <Picker.Item value="s" label="Small" />
        <Picker.Item value="m" label="Medium" />
      </Picker>
      <slider appearance="native" accessibilityLabel="Volume" min={0} max={10} value={3} testID="volume" />
      <view class="a11y-meter" role="progressbar" aria-label="Upload" aria-valuemin="0" aria-valuemax="200" aria-valuenow="50" aria-valuetext="25 percent" testID="upload">
        <view class="a11y-meter-fill" />
      </view>
    </view>
    <view class="a11y-tabs" role="tablist" aria-label="Views">
      <view class="a11y-tab" role="tab" tabIndex={0} aria-selected={tab === 'one' ? 'true' : 'false'} testID="tab-one" onClick={() => setTab('one')}>One</view>
      <view class="a11y-tab" role="tab" tabIndex={-1} aria-selected={tab === 'two' ? 'true' : 'false'} testID="tab-two" onClick={() => setTab('two')}>Two</view>
    </view>
    <pressable class="a11y-button" aria-pressed={bold ? 'true' : 'false'} aria-describedby="a11y-hint" testID="bold" onPress={() => setBold(!bold)}>Bold</pressable>
    <text id="a11y-hint" class="a11y-hint">Toggles bold text</text>
    <pressable class="a11y-button" aria-expanded={open ? 'true' : 'false'} testID="more" onPress={() => setOpen(!open)}>More options</pressable>
    @if (open) {
      <text testID="more-panel">Extra options</text>
    }
    <view class="a11y-actions" testID="actions">
      <pressable class="a11y-button" testID="add" onPress={() => setCount(count + 1)}>Add item</pressable>
      <text class="a11y-status" aria-live="polite" testID="status">{count + ' items'}</text>
    </view>
    <view role="list" class="a11y-list" aria-label="Items">
      <view role="listitem">First</view>
      <view role="listitem">Second</view>
    </view>
    <style>
      .a11y-demo { gap: 10px; }
      .a11y-group { display: flex; flex-direction: column; gap: 6px; }
      .a11y-sub { font-weight: bold; margin: 0; font-size: 16px; }
      .a11y-field { width: 240px; font-size: 0.875em; line-height: normal; color: inherit; background-color: transparent; border: 1px solid rgba(127, 127, 127, 0.32); border-radius: 6px; padding: 4px 8px; margin: 0; }
      .a11y-meter { width: 240px; height: 8px; border-radius: 4px; background: #d1d1d6; }
      .a11y-meter-fill { width: 25%; height: 8px; border-radius: 4px; background: #34c759; }
      .a11y-row { display: flex; flex-direction: row; align-items: center; gap: 4px; }
      .a11y-tabs { display: flex; flex-direction: row; gap: 8px; }
      .a11y-tab { padding: 4px 10px; border: 1px solid #8a8a8e; border-radius: 6px; }
      .a11y-button { display: inline-block; font-size: 0.875em; line-height: normal; text-align: center; background-color: rgba(127, 127, 127, 0.16); border: 1px solid rgba(127, 127, 127, 0.32); border-radius: 6px; padding: 4px 12px; align-self: flex-start; }
      .a11y-hint { font-size: 12px; }
      .a11y-actions { display: flex; flex-direction: column; gap: 6px; }
      .a11y-status { margin: 0; }
      .a11y-list { margin: 0; padding-left: 0; }
    </style>
  </view>
}
