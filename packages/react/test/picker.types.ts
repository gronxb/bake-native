// Read by `tsc` in picker-types.test.ts. The props that the build takes on a Picker (UI_COMPONENTS).
import type { PickerProps as ReactPicker } from '../src/ui/index.js';
import type { PickerProps as OctanePicker } from '../../octane/src/ui/index.js';

export const react: ReactPicker = { class: 'wide', selectedValue: 'a' };
export const octane: OctanePicker = { class: 'wide', selectedValue: 'a' };
// @ts-expect-error -- the build refuses className on a Picker
export const reactName: ReactPicker = { className: 'wide' };
// @ts-expect-error -- the build refuses className on a Picker
export const octaneName: OctanePicker = { className: 'wide' };
