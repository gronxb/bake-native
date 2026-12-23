import SUPPORT from '../native-support.json' with { type: 'json' };
import { svgTextIssue } from '../markup-support.js';
import { TAG_NAMES } from './schema.js';
import { requireRegisteredView } from '../views.js';

export const TAG_ID = Object.create(null);
for (let i = 0; i < TAG_NAMES.length; i++) TAG_ID[TAG_NAMES[i]] = i;

// Creation discriminators from bake-core/custom_view.rs. 7 is a payload discriminator only.
export const CUSTOM_TYPE = Object.freeze({
  Chart: 1,
  Video: 2,
  Svg: 3,
  Control: 4,
  SwiftUi: 5,
  Canvas: 6,
  Header: 8,
  TabBar: 9,
  Checkbox: 10,
  Radio: 11,
  Select: 12,
  Progress: 13,
  Meter: 14,
  Date: 15,
  Time: 16,
  DateTime: 17,
  Color: 18,
});
const swiftTags = new Set(SUPPORT.elements.supported['swiftui-*'].kinds.map((kind) => 'swiftui-' + kind));
for (const name of swiftTags) TAG_ID[name] = TAG_ID.Custom;

export function isSwiftTag(type) {
  return swiftTags.has(type);
}
const builtins = new Set(Object.values(CUSTOM_TYPE));
const aliases = {
  'bake-container': 'View',
  'bake-text': 'Text',
  'bake-image': 'Image',
  'bake-scroll': 'ScrollView',
  'bake-list': 'List',
  'bake-textinput': 'TextInput',
  'bake-switch': 'Switch',
  'bake-slider': 'Slider',
  'bake-spinner': 'ActivityIndicator',
  'bake-modal': 'Modal',
  'bake-webview': 'WebView',
  svg: 'Svg',
  'bake-custom': 'Custom',
};
for (const [alias, name] of Object.entries(aliases)) TAG_ID[alias] = TAG_ID[name];

const customAliases = new Map([
  ['bake-header', CUSTOM_TYPE.Header],
  ['bake-tabbar', CUSTOM_TYPE.TabBar],
  ['bake-chart', CUSTOM_TYPE.Chart],
  ['bake-view-video', CUSTOM_TYPE.Video],
]);
for (const alias of customAliases.keys()) TAG_ID[alias] = TAG_ID.Custom;

export const TEXT_TAG_SET = new Set(['Text', 'bake-text']);

// A subtype belongs to a Custom record. Attaching one to an arbitrary tag must
// never turn unsupported markup into an accepted native view.
export function resolveSignalTag(type, props) {
  const tag = typeof type === 'string' ? TAG_ID[type] : undefined;
  if (tag !== undefined && tag !== TAG_ID.Custom) return { tag, customTypeId: 0 };
  if (isSwiftTag(type)) return { tag, customTypeId: CUSTOM_TYPE.SwiftUi };
  const fixed = customAliases.get(type);
  if (fixed) return { tag, customTypeId: fixed };
  const customTypeId = Number(props?.customTypeId ?? props?.['data-bake-custom-type'] ?? 0);
  if (tag === TAG_ID.Custom || (typeof type === 'string' && type.startsWith('bake-') && customTypeId >= 100)) {
    if (
      !Number.isInteger(customTypeId) ||
      customTypeId > 65535 ||
      (customTypeId !== 0 && customTypeId < 100 && !builtins.has(customTypeId))
    ) {
      throw new Error('BakeNative fail-closed: invalid custom type ' + customTypeId);
    }
    if (customTypeId >= 100) requireRegisteredView(customTypeId);
    return { tag: TAG_ID.Custom, customTypeId };
  }
  const svgText = svgTextIssue(type);
  if (svgText) throw new Error('BakeNative fail-closed: ' + svgText.message);
  throw new Error('BakeNative fail-closed: unsupported element tag "' + String(type) + '"');
}

/** Only the built-in Chart takes `points`. The build (compiler markup.ts) and the property writer say so. */
export const CUSTOM_VIEW_POINTS = {
  what: '`points` on an app-registered custom view (type ID 100 or above)',
  why: 'only the built-in Chart takes it, and the native view would never get the data',
  instead: '`customPayload={{ points }}`, read in the native view',
};

// The host bridge also exposes a numeric lookup for callers that only need the kind.
export function resolveTag(type) {
  return resolveSignalTag(type).tag;
}
