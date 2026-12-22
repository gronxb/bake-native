// Only these declarations belong in the zero-specificity .bn-view rule.
export const VIEW_UA_DECLARATIONS = Object.freeze({
  display: 'flex',
  flexDirection: 'column',
  boxSizing: 'border-box',
});

export const VIEW_COMPUTED_DEFAULTS = Object.freeze({
  ...VIEW_UA_DECLARATIONS,
  flexShrink: 1,
  flexBasis: 'auto',
  flexGrow: 0,
  minWidth: 'auto',
  minHeight: 'auto',
  alignItems: 'normal',
  alignContent: 'normal',
  justifyContent: 'normal',
  position: 'static',
  overflow: 'visible',
  zIndex: 'auto',
  borderStyle: 'none',
});

// RN components opt in by supplying these as author styles.
// borderWidth: 0 prevents Web's CSS initial `medium` (3px) when borderStyle is solid,
// and borderColor: '#000000' matches React Native's opaque black default border color.
export const RN_VIEW_COMPAT_DEFAULTS = Object.freeze({
  flexShrink: 0,
  minWidth: 0,
  minHeight: 0,
  position: 'relative',
  alignContent: 'flex-start',
  borderWidth: 0,
  borderStyle: 'solid',
  borderColor: '#000000',
});

/** @type {ReadonlySet<string>} */
export const DISALLOWED_VIEW_DISPLAYS = Object.freeze(
  new Set([
    'inline',
    'block',
    'inline-block',
    'table',
    'table-row',
    'table-cell',
    'table-row-group',
    'table-header-group',
    'table-footer-group',
    'table-column',
    'table-column-group',
    'table-caption',
    'inline-table',
  ]),
);

/** @param {Record<string, unknown>} [authorStyle] */
export function resolveViewStyle(authorStyle) {
  const style = { ...VIEW_COMPUTED_DEFAULTS, ...authorStyle };
  if (DISALLOWED_VIEW_DISPLAYS.has(style.display)) {
    throw new Error('Unsupported display "' + style.display + '" on <View> or <view>. Use flex layout.');
  }
  return style;
}

/**
 * CSS Flexbox §4 exposes text as anonymous items. Preserve ignored slots in
 * the flattened result so callers can match each item to its child.
 * @param {unknown} child
 * @returns {import('./host.js').ViewChild | import('./host.js').ViewChild[]}
 */
export function classifyViewChild(child) {
  if (Array.isArray(child)) return child.flatMap(classifyViewChild);
  if ((typeof child === 'string' && child.length > 0) || Number.isFinite(child)) {
    return { kind: 'anonymous-flex-item', text: String(child) };
  }
  if (child == null || typeof child === 'boolean' || child === '' || typeof child === 'number') {
    return { kind: 'ignored' };
  }
  return { kind: 'element', value: child };
}

export function formatViewUaCss(selector = '.bn-view') {
  const declarations = Object.entries(VIEW_UA_DECLARATIONS).map(([key, value]) => {
    const property = key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
    return property + ': ' + value + ';';
  });
  return selector + ' { ' + declarations.join(' ') + ' }';
}
