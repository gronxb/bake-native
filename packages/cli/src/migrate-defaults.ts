import { RN_VIEW_COMPAT_DEFAULTS } from '@bake-native/core/host';

// Pure, renderer-independent inputs. The caller resolves selectors, utilities and
// inline styles in the source cascade before asking which defaults to preserve.
export type Declarations = Record<string, string | number>;
export type Primitive = 'view' | 'scroll-view' | 'pressable' | 'text' | 'input';

export interface MigrationContext {
  /** Use only for a real Preflight reset, not for a utilities-only stylesheet. */
  preflight?: boolean;
  display?: string;
  inputType?: string;
  /** An inline box in normal flow can lose intrinsic sizing. Flex items are blockified. */
  losesInlineSizing?: 'normal-flow' | 'stretch-column';
  /** Property names, including shorthands, explicitly supplied by the author. */
  authored?: Iterable<string>;
  /** Overrides for renderer-specific defaults and retained styles on the replacement. */
  targetDefaults?: Declarations;
  target?: Primitive;
}

const text = { fontSize: 'inherit', fontWeight: 'inherit' };
const column = { ...text, flexDirection: 'column' };
const targets: Record<Primitive, Declarations> = {
  view: column,
  'scroll-view': column,
  pressable: { ...column, textAlign: 'start' },
  text,
  input: { boxSizing: 'border-box' },
};

const flexDirections = ['row', 'row-reverse', 'column', 'column-reverse'] as const;
const directionUtilities = new Map(
  flexDirections.map((direction) => ['flex-' + direction.replace('column', 'col'), direction]),
);
export function flexUtility(token: string) {
  if (token === 'flex' || token === 'inline-flex') return { display: token };
  const flexDirection = directionUtilities.get(token);
  if (flexDirection) return { flexDirection };
}

export function columnPrimitive(name: string): Primitive | undefined {
  const tag = (name === 'ScrollView' ? 'scroll-view' : name.replace(/^[A-Z]/, (c) => c.toLowerCase())) as Primitive;
  return Object.hasOwn(targets, tag) && targets[tag].flexDirection === 'column' ? tag : undefined;
}

// Heading font sizes are relative to the parent. Block margins are relative
// to the heading's own font, including an authored font size.
function heading(fontSize: string, margin: string) {
  return {
    target: 'text',
    defaults: { fontSize, fontWeight: 'bold', marginTop: margin, marginBottom: margin },
    reset: text,
    flex: htmlFlex,
  } as const;
}

const htmlFlex = { flexDirection: 'row' };
const view = { target: 'view', flex: htmlFlex } as const;
const buttonBox = {
  // The original BakeNative Web control sheet (packages/core/src/controls.css).
  fontSize: '0.875em',
  paddingTop: 4,
  paddingBottom: 4,
  paddingLeft: 12,
  paddingRight: 12,
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'rgba(127, 127, 127, 0.32)',
  borderRadius: 6,
  backgroundColor: 'rgba(127, 127, 127, 0.16)',
};

export interface Source {
  target: Primitive;
  defaults?: Declarations;
  reset?: Declarations;
  flex?: Declarations;
  intrinsic?: Declarations;
}

// A BakeNative View already has column defaults. Only a confirmed React
// Native import should be passed as react-native:View.
export const migrationSources: Readonly<Record<string, Source>> = {
  div: view,
  main: view,
  section: view,
  header: view,
  footer: view,
  nav: view,
  aside: view,
  article: view,
  form: view,
  ul: view,
  ol: view,
  li: view,
  label: view,
  span: { target: 'text', defaults: text, flex: htmlFlex },
  p: { target: 'text', defaults: { ...text, marginTop: '1em', marginBottom: '1em' }, reset: text, flex: htmlFlex },
  h1: heading('2em', '0.67em'),
  h2: heading('1.5em', '0.83em'),
  h3: heading('1.17em', '1em'),
  h4: heading('1em', '1.33em'),
  h5: heading('0.83em', '1.67em'),
  h6: heading('0.67em', '2.33em'),
  button: {
    target: 'pressable',
    defaults: { ...buttonBox, textAlign: 'center' },
    reset: { textAlign: 'center' },
    intrinsic: { alignItems: 'center', justifyContent: 'center' },
    flex: htmlFlex,
  },
  input: { target: 'input', defaults: { boxSizing: 'content-box' }, reset: { boxSizing: 'border-box' } },
  textarea: { target: 'input', defaults: { boxSizing: 'content-box' }, reset: { boxSizing: 'border-box' } },
  'react-native:View': {
    target: 'view',
    defaults: { ...RN_VIEW_COMPAT_DEFAULTS },
  },
};

const borderBoxTypes = new Set(['button', 'checkbox', 'color', 'radio', 'reset', 'search', 'submit']);

function explicitProperties(authored: Iterable<string>) {
  const keys = new Set<string>();
  for (const property of authored) {
    const key = property.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    keys.add(key);
    if (key === 'flex') keys.add('flexShrink');
    if (key === 'flexFlow') keys.add('flexDirection');
    if (key === 'font') keys.add('fontSize').add('fontWeight');
    if (key === 'background') keys.add('backgroundColor');
    if (key === 'border') keys.add('borderWidth').add('borderColor').add('borderStyle');
    for (const prop of ['padding', 'margin']) {
      if ([prop, prop + 'Vertical', prop + 'Block'].includes(key)) keys.add(prop + 'Top').add(prop + 'Bottom');
      if ([prop, prop + 'Horizontal', prop + 'Inline'].includes(key)) keys.add(prop + 'Left').add(prop + 'Right');
    }
  }
  return keys;
}

/** Return only missing declarations. Unknown source tags carry no inferred defaults. */
export function migrationDefaults(
  tag: string,
  context: MigrationContext = {},
  sources: Readonly<Record<string, Source>> = migrationSources,
): Declarations {
  if (!Object.hasOwn(sources, tag)) return {};
  const source = sources[tag];
  const flex = context.display === 'flex' || context.display === 'inline-flex';
  const target = context.target ?? (tag === 'span' && flex ? 'view' : source.target);
  const baseline = { ...targets[target], ...context.targetDefaults };
  const result = { ...(context.preflight ? (source.reset ?? source.defaults) : source.defaults) };
  const authored = explicitProperties(context.authored ?? []);
  if (tag === 'input' && borderBoxTypes.has(context.inputType?.toLowerCase() ?? 'text')) {
    result.boxSizing = 'border-box';
  }
  if (flex && columnPrimitive(target)) Object.assign(result, source.flex);
  if (!flex && source.intrinsic) {
    Object.assign(result, source.intrinsic);
    // Let an explicitly left/right-aligned label occupy the full cross axis.
    if (authored.has('textAlign')) delete result.alignItems;
  }
  const inline = context.display === 'inline-flex' || (source.intrinsic && !context.display);
  if (inline && source.flex && context.losesInlineSizing && !authored.has('width')) {
    if (context.losesInlineSizing === 'stretch-column') result.alignSelf = 'flex-start';
    else result.width = 'fit-content';
  }
  return Object.fromEntries(
    Object.entries(result).filter(([key, value]) => !authored.has(key) && baseline[key] !== value),
  );
}
