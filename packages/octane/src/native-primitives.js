// Intrinsic TSRX names and their canonical Octane components. Keep SVG descendants
// in the SVG namespace, where text, image, switch and view already have meanings.
const aliases = Object.freeze({
  view: 'View',
  text: 'Text',
  image: 'Image',
  'scroll-view': 'ScrollView',
  list: 'List',
  input: 'TextInput',
  switch: 'Switch',
  slider: 'Slider',
  spinner: 'ActivityIndicator',
  modal: 'Modal',
  svg: 'Svg',
  webview: 'BakeWebView',
  custom: 'CustomView',
});
const components = new Set(Object.values(aliases));

/** @param {string} name */
export function primitiveName(name) {
  if (Object.hasOwn(aliases, name)) return aliases[name];
  return components.has(name) ? name : undefined;
}
