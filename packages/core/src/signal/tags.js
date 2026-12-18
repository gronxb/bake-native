// Pure element tag lookup table and inline/text tag classification for Signal.
import { TAG_NAMES } from './schema.js';

export const TAG_ID = Object.create(null);
for (let i = 0; i < TAG_NAMES.length; i++) {
  TAG_ID[TAG_NAMES[i]] = i;
}
// Legacy/internal aliases mapped onto direct tags
TAG_ID['bake-container'] = TAG_ID.View;
TAG_ID['bake-text'] = TAG_ID.Text;
TAG_ID['bake-image'] = TAG_ID.Image;
TAG_ID['bake-header'] = TAG_ID.NativeHeader;
TAG_ID['bake-tabbar'] = TAG_ID.NativeTabBar;
TAG_ID['bake-list'] = TAG_ID.List;
TAG_ID['bake-chart'] = TAG_ID.Chart;
TAG_ID['bake-scroll'] = TAG_ID.ScrollView;
TAG_ID['bake-spinner'] = TAG_ID.ActivityIndicator;
TAG_ID['bake-custom'] = TAG_ID.Custom;
TAG_ID['bake-switch'] = TAG_ID.Switch;
TAG_ID['bake-modal'] = TAG_ID.Modal;
TAG_ID['bake-textinput'] = TAG_ID.TextInput;

export const TEXT_TAG_SET = new Set([
  'Text',
  'bake-text',
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'label',
  'a',
  'strong',
  'b',
  'em',
  'code',
  'kbd',
  'pre',
  'small',
  's',
  'strike',
  'del',
]);

export function resolveTag(type) {
  const id = TAG_ID[type];
  if (id === undefined) {
    throw new Error(`BakeNative fail-closed: unsupported element tag "${String(type)}"`);
  }
  return id;
}
