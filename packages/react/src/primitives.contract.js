export { SWIFT_UI_COMPONENTS, SWIFT_UI_MODIFIERS } from './ui/swift-ui/scope.js';
export { validateStyleProperty } from './style.js';
import { hostEvents } from './host-attributes.js';
import { hiddenValueError, imageFit, imageSource, unusedPropIssue } from '@bake-native/core/host';

const ariaCommon = [
  'role',
  'aria-label',
  'aria-describedby',
  'aria-description',
  'aria-disabled',
  'aria-checked',
  'aria-pressed',
  'aria-expanded',
  'aria-selected',
  'aria-current',
  'aria-busy',
  'aria-invalid',
  'aria-required',
  'aria-haspopup',
  'aria-live',
  'aria-modal',
  'aria-level',
  'aria-valuemin',
  'aria-valuemax',
  'aria-valuenow',
  'aria-valuetext',
];

const common = [
  'hidden',
  'key',
  'children',
  'style',
  'className',
  'testID',
  'nativeID',
  'accessible',
  'accessibilityLabel',
  'accessibilityHint',
  'accessibilityRole',
  'accessibilityState',
  'accessibilityValue',
  'accessibilityLiveRegion',
  'accessibilityElementsHidden',
  'importantForAccessibility',
  ...ariaCommon,
];
const standard = [...common, 'id', 'tabIndex', 'aria-hidden', ...hostEvents];
const view = [...common, 'onLayout', 'onKeyDown', 'ref', 'aria-hidden'];

export const primitiveProps = {
  View: [...standard, 'onLayout', 'ref'],
  SafeAreaView: [...standard, 'onLayout', 'ref', 'edges'],
  Text: [...standard, 'ref', 'numberOfLines', 'onPress'],
  Image: [...common.filter((key) => key !== 'children'), 'source', 'resizeMode', 'alt', 'onLoad', 'onError'],
  Pressable: [
    ...standard,
    'onLayout',
    'ref',
    'onPress',
    'onLongPress',
    'delayLongPress',
    'onPressIn',
    'onPressOut',
    'disabled',
  ],
  TouchableOpacity: [
    ...common,
    'onLayout',
    'onPress',
    'onLongPress',
    'delayLongPress',
    'onPressIn',
    'onPressOut',
    'disabled',
    'activeOpacity',
  ],
  TouchableHighlight: [
    ...common,
    'onLayout',
    'onPress',
    'onLongPress',
    'delayLongPress',
    'onPressIn',
    'onPressOut',
    'disabled',
    'underlayColor',
  ],
  ImageBackground: [...view, 'source', 'resizeMode', 'imageStyle', 'alt', 'onLoad', 'onError'],
  ScrollView: [
    ...view,
    'horizontal',
    'contentContainerStyle',
    'pagingEnabled',
    'snapToInterval',
    'onScrollBeginDrag',
    'onScrollEndDrag',
    'onMomentumScrollEnd',
    'onScroll',
    'showsHorizontalScrollIndicator',
    'showsVerticalScrollIndicator',
  ],
  TextInput: [
    ...common.filter((key) => key !== 'children'),
    'ref',
    'value',
    'defaultValue',
    'placeholder',
    'placeholderTextColor',
    'onChangeText',
    'onChange',
    'onFocus',
    'onBlur',
    'onKeyDown',
    'onSubmitEditing',
    'editable',
    'multiline',
    'numberOfLines',
    'secureTextEntry',
    'maxLength',
    'size',
    'keyboardType',
    'returnKeyType',
    'autoCapitalize',
    'autoCorrect',
    'autoFocus',
    'readOnly',
  ],
  Switch: [...common.filter((key) => key !== 'children'), 'ref', 'value', 'onValueChange', 'disabled'],
  ActivityIndicator: [...common.filter((key) => key !== 'children'), 'ref', 'animating', 'size', 'color'],
  // As ModalProps: no ref, onLayout, animationType or onShow (none of them reach the modal).
  Modal: [
    ...common,
    'level',
    'trapFocus',
    'passThrough',
    'backdropColor',
    'onPressOutside',
    'visible',
    'transparent',
    'onRequestClose',
    'onDismiss',
    'onKeyDown',
  ],
};

const roles = [
  'none',
  'presentation',
  'button',
  'header',
  'heading',
  'image',
  'img',
  'link',
  'text',
  'alert',
  'alertdialog',
  'dialog',
  'status',
  'log',
  'tooltip',
  'checkbox',
  'combobox',
  'listbox',
  'option',
  'list',
  'listitem',
  'menu',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'progressbar',
  'meter',
  'radio',
  'radiogroup',
  'search',
  'searchbox',
  'spinbutton',
  'switch',
  'tab',
  'tablist',
  'tabpanel',
  'toolbar',
  'adjustable',
  'slider',
  'textbox',
  'navigation',
  'main',
  'banner',
  'contentinfo',
  'region',
  'complementary',
  'form',
  'article',
  'separator',
  'group',
  'table',
  'grid',
  'row',
  'cell',
  'gridcell',
  'columnheader',
  'paragraph',
  'figure',
  'note',
];
const states = ['busy', 'checked', 'disabled', 'expanded', 'selected'];
const liveRegions = ['none', 'polite', 'assertive'];
const importanceValues = ['auto', 'yes', 'no', 'no-hide-descendants'];
const hasPopupValues = ['false', 'true', 'menu', 'listbox', 'tree', 'grid', 'dialog'];
const currentValues = ['false', 'true', 'page', 'step', 'location', 'date', 'time'];

const supported = Object.fromEntries(Object.entries(primitiveProps).map(([name, keys]) => [name, new Set(keys)]));
const strings = new Set([
  'className',
  'id',
  'testID',
  'nativeID',
  'accessibilityLabel',
  'accessibilityHint',
  'alt',
  'aria-label',
  'aria-describedby',
  'aria-description',
  'aria-valuetext',
]);

export function validatePrimitiveProp(name, key, value) {
  const keys = supported[name];
  const unused = unusedPropIssue(name, key);
  if (unused) throw new Error(unused.message);
  if (!keys?.has(key) && !(keys?.has('id') && (key.startsWith('aria-') || key.startsWith('data-')))) {
    const guide =
      key === 'onLayout'
        ? 'Wrap the text in a View and put onLayout on that View.'
        : key === 'ref'
          ? `Wrap the ${name} in a View and put the ref on that View.`
          : key.startsWith('on')
            ? 'Use Pressable with onPress for activation.'
            : `Use a supported ${name} prop: ${primitiveProps[name]?.join(', ')}.`;
    throw new Error(`Unsupported ${name} prop "${key}". ${guide}`);
  }
  if (value == null) return;
  if (key === 'hidden') {
    const refused = hiddenValueError(value);
    if (refused) throw new Error(refused);
  } else if (key === 'accessibilityState') {
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('accessibilityState must be an object with disabled, selected, checked, busy or expanded.');
    }
    for (const [state, flag] of Object.entries(value)) {
      if (!states.includes(state)) {
        throw new Error(
          `Unsupported accessibilityState.${state}. Use a boolean for ${states.join(', ')} or "mixed" for checked.`,
        );
      }
      if (flag === undefined) continue;
      if (typeof flag !== 'boolean' && !(state === 'checked' && flag === 'mixed')) {
        throw new Error(
          `Unsupported accessibilityState.${state}. Use a boolean for ${states.join(', ')} or "mixed" for checked.`,
        );
      }
    }
  } else if (key === 'role' && typeof value !== 'string') {
    throw new Error('role must be a string.');
  } else if (key === 'tabIndex' && !Number.isInteger(value)) {
    throw new Error('tabIndex must be an integer.');
  } else if (key === 'accessibilityRole' && !roles.includes(value)) {
    throw new Error(`Unsupported ${key} "${value}". Use one of ${roles.join(', ')}.`);
  } else if (key === 'accessibilityValue') {
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('accessibilityValue must be an object with min, max, now or text.');
    }
    for (const [k, v] of Object.entries(value)) {
      if (v == null) continue;
      if (k === 'text') {
        if (typeof v !== 'string') throw new Error('accessibilityValue.text must be a string.');
      } else if (k === 'min' || k === 'max' || k === 'now') {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          throw new Error(`accessibilityValue.${k} must be a finite number.`);
        }
      } else {
        throw new Error(`Unsupported accessibilityValue.${k}. Use min, max, now or text.`);
      }
    }
  } else if (
    (key === 'accessibilityLiveRegion' || (key === 'aria-live' && value !== 'off')) &&
    !liveRegions.includes(value)
  ) {
    throw new Error(`Unsupported ${key} "${value}". Use one of ${liveRegions.join(', ')}.`);
  } else if (key === 'importantForAccessibility' && !importanceValues.includes(value)) {
    throw new Error(`Unsupported importantForAccessibility "${value}". Use one of ${importanceValues.join(', ')}.`);
  } else if ((key === 'accessible' || key === 'accessibilityElementsHidden') && typeof value !== 'boolean') {
    throw new Error(`${key} must be a boolean.`);
  } else if (
    (key === 'aria-disabled' ||
      key === 'aria-expanded' ||
      key === 'aria-selected' ||
      key === 'aria-busy' ||
      (key === 'aria-invalid' && value !== 'grammar' && value !== 'spelling') ||
      key === 'aria-required' ||
      key === 'aria-modal') &&
    typeof value !== 'boolean' &&
    value !== 'true' &&
    value !== 'false'
  ) {
    throw new Error(`${key} must be a boolean.`);
  } else if (
    (key === 'aria-checked' || key === 'aria-pressed') &&
    typeof value !== 'boolean' &&
    value !== 'true' &&
    value !== 'false' &&
    value !== 'mixed'
  ) {
    throw new Error(`${key} must be a boolean or "mixed".`);
  } else if (key === 'aria-haspopup' && typeof value !== 'boolean' && !hasPopupValues.includes(String(value))) {
    throw new Error(`Unsupported aria-haspopup "${value}". Use a boolean or one of ${hasPopupValues.join(', ')}.`);
  } else if (key === 'aria-current' && typeof value !== 'boolean' && !currentValues.includes(String(value))) {
    throw new Error(`Unsupported aria-current "${value}". Use a boolean or one of ${currentValues.join(', ')}.`);
  } else if (
    (key === 'aria-level' || key === 'aria-valuemin' || key === 'aria-valuemax' || key === 'aria-valuenow') &&
    (typeof value !== 'number' || !Number.isFinite(value))
  ) {
    throw new Error(`${key} must be a finite number.`);
  } else if (key.startsWith('on') && typeof value !== 'function') {
    throw new Error(`${key} must be a function. Pass an event handler such as ${key}={handle${key.slice(2)}}.`);
  } else if (key === 'snapToInterval' && (!Number.isFinite(value) || value <= 0)) {
    throw new Error('snapToInterval must be a positive finite number.');
  } else if (key === 'pagingEnabled' && typeof value !== 'boolean') {
    throw new Error('pagingEnabled must be a boolean.');
  } else if (key === 'delayLongPress' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('delayLongPress must be a non-negative finite number.');
  } else if (key === 'numberOfLines' && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
    throw new Error('numberOfLines must be a non-negative integer.');
  } else if (key === 'ref' && typeof value !== 'function' && (typeof value !== 'object' || !('current' in value))) {
    throw new Error(
      'ref must be a ref object or a callback. Pass useRef<ViewRef>(null) or a function that takes the ViewRef.',
    );
  } else if (key === 'aria-hidden' && typeof value !== 'boolean' && value !== 'true' && value !== 'false') {
    throw new Error(
      'aria-hidden must be a boolean. Use aria-hidden={true} to hide the View and its subtree from assistive technology.',
    );
  } else if (key === 'disabled' && typeof value !== 'boolean') {
    throw new Error('disabled must be a boolean. Use disabled={true} or disabled={false}.');
  } else if (name !== 'Pressable' && (key === 'children' || key === 'style') && typeof value === 'function') {
    throw new Error(
      `Unsupported ${name} ${key} callback. Pass a rendered child or a style object and use React state for updates.`,
    );
  } else if (name === 'Image' && key === 'source') {
    imageSource(value);
  } else if (name === 'Image' && key === 'resizeMode') {
    imageFit(value);
  } else if (typeof value !== 'string' && strings.has(key)) {
    throw new Error(`${key} must be a string. Pass a text value such as ${key}="label".`);
  }
}
