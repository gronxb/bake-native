// Read by `tsc` in picker-types.test.ts. The props that the build takes on a Picker (UI_COMPONENTS).
import type { PickerProps as ReactPicker } from '../src/ui/index.js';
import type { PickerProps as OctanePicker } from '../../octane/src/ui/index.js';
import { Picker as SwiftPicker, TabView } from '../src/ui/swift-ui/index.js';

export const react: ReactPicker = { class: 'wide', selectedValue: 'a' };
export const octane: OctanePicker = { class: 'wide', selectedValue: 'a' };
// @ts-expect-error -- the build refuses className on a Picker
export const reactName: ReactPicker = { className: 'wide' };
// @ts-expect-error -- the build refuses className on a Picker
export const octaneName: OctanePicker = { className: 'wide' };

export const noChoice = SwiftPicker({
  selection: null as 'a' | 'b' | null,
  onSelectionChange: (value: 'a' | 'b') => value,
});
export const ownValue = SwiftPicker({ label: 'Sort' });
// @ts-expect-error -- a TabView always shows a tab
export const noTab = TabView({ selection: null });
