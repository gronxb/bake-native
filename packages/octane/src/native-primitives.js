// Intrinsic TSRX names and their canonical Octane components.
const aliases = Object.freeze({
  view: 'View',
  text: 'Text',
  pressable: 'Pressable',
  image: 'Image',
  'scroll-view': 'ScrollView',
  list: 'List',
  input: 'TextInput',
  switch: 'Switch',
  slider: 'Slider',
  spinner: 'ActivityIndicator',
  modal: 'Modal',
  svg: 'Svg',
  webview: 'WebView',
  custom: 'CustomView',
});
export const primitiveTags = new Map(Object.entries(aliases).map(([tag, component]) => [component, tag]));

/** @param {string} name */
export function primitiveName(name) {
  if (Object.hasOwn(aliases, name)) return aliases[name];
  return primitiveTags.has(name) ? name : undefined;
}
