import * as elements from './elements.js';
import * as swift from './swift-host.js';

// bake build defines __BAKE_TARGET__ and drops the other branch; Node (component tests) gets the
// Universal elements.
const target = typeof __BAKE_TARGET__ === 'undefined' ? undefined : __BAKE_TARGET__;
const ios = target === 'ios';
export const Host = ios ? swift.Host : elements.Host;
export const BottomSheet = ios ? swift.BottomSheet : elements.BottomSheet;
export const Column = ios ? swift.Column : elements.Column;
export const Row = ios ? swift.Row : elements.Row;
export const Spacer = ios ? swift.Spacer : elements.Spacer;
export const Text = ios ? swift.Text : elements.Text;
export const Button = ios ? swift.Button : elements.Button;
export const Switch = ios ? swift.Switch : elements.Switch;
export const Checkbox = ios ? swift.Checkbox : elements.Checkbox;
export const Slider = ios ? swift.Slider : elements.Slider;
export const Picker = ios ? swift.Picker : elements.Picker;
export const PickerItem = ios ? swift.PickerItem : elements.PickerItem;
Picker.Item = PickerItem;
export const TextInput = ios ? swift.TextInput : elements.TextInput;
export { Header, TabBar } from './navigation.js';
export { TAB_ICONS } from '@bake-native/core/host';
