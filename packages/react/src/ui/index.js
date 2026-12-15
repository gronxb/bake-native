import * as elements from './elements.js';
import * as swift from './swift-host.js';

// bake build defines __BAKE_TARGET__ and drops the other branch; Node (component tests) gets the
// Universal elements.
const target = typeof __BAKE_TARGET__ === 'undefined' ? undefined : __BAKE_TARGET__;
const apple = target === 'ios' || target === 'mac';
export const Host = apple ? swift.Host : elements.Host;
export const BottomSheet = apple ? swift.BottomSheet : elements.BottomSheet;
export const Column = apple ? swift.Column : elements.Column;
export const Row = apple ? swift.Row : elements.Row;
export const Spacer = apple ? swift.Spacer : elements.Spacer;
export const Text = apple ? swift.Text : elements.Text;
export const Button = apple ? swift.Button : elements.Button;
export const Switch = apple ? swift.Switch : elements.Switch;
export const Checkbox = apple ? swift.Checkbox : elements.Checkbox;
export const Slider = apple ? swift.Slider : elements.Slider;
export const Picker = apple ? swift.Picker : elements.Picker;
export const PickerItem = apple ? swift.PickerItem : elements.PickerItem;
Picker.Item = PickerItem;
export const TextInput = apple ? swift.TextInput : elements.TextInput;
export { Header, TabBar } from './navigation.js';
export { TAB_ICONS } from '@bake-native/core/host';
