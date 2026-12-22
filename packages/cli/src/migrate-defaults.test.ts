import { RN_VIEW_COMPAT_DEFAULTS } from '@bake-native/core/host';
import { expect, test } from 'vitest';
import { type MigrationContext, migrationDefaults, migrationSources } from './migrate-defaults.ts';

test('HTML flex rows only need a direction on a column primitive', () => {
  for (const tag of ['div', 'section', 'header', 'nav', 'span', 'button']) {
    for (const display of ['flex', 'inline-flex']) {
      const options = { display, target: 'view' as const, preflight: true };
      expect(migrationDefaults(tag, options)).toHaveProperty('flexDirection', 'row');
      for (const property of ['flexDirection', 'flex-direction', 'flexFlow']) {
        expect(migrationDefaults(tag, { ...options, authored: [property] })).not.toHaveProperty('flexDirection');
      }
    }
  }
  expect(migrationDefaults('div')).toEqual({});
  expect(migrationDefaults('View', { display: 'flex' })).toEqual({});
  expect(migrationDefaults('span', { display: 'inline-flex' })).toEqual({ flexDirection: 'row' });
  expect(migrationDefaults('span', { display: 'inline-flex', target: 'text' })).toEqual({});
  expect(migrationDefaults('div', { display: 'flex', targetDefaults: { flexDirection: 'row' } })).toEqual({});
});

test('preserve shrink-to-fit only when the source loses inline sizing', () => {
  const inline = { display: 'inline-flex', losesInlineSizing: 'normal-flow' } as const;
  expect(migrationDefaults('div', inline)).toEqual({ flexDirection: 'row', width: 'fit-content' });
  expect(migrationDefaults('div', { ...inline, authored: ['width'] })).toEqual({ flexDirection: 'row' });
  expect(migrationDefaults('button', { ...inline, preflight: true })).toEqual({
    textAlign: 'center',
    flexDirection: 'row',
    width: 'fit-content',
  });
  expect(migrationDefaults('button', { preflight: true, losesInlineSizing: 'normal-flow' })).toEqual({
    textAlign: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    width: 'fit-content',
  });
});

test('prevent stretching without displacing authored sizing or alignment', () => {
  const stretch = { display: 'inline-flex', losesInlineSizing: 'stretch-column' } as const;
  expect(migrationDefaults('span', stretch)).toEqual({ flexDirection: 'row', alignSelf: 'flex-start' });
  for (const key of ['width', 'align-self']) {
    expect(migrationDefaults('span', { ...stretch, authored: [key] })).toEqual({ flexDirection: 'row' });
  }
});

test('the control baseline yields to authored axes and to Preflight', () => {
  const authored = ['padding-inline', 'border', 'borderRadius', 'textAlign', 'background', 'font', 'justifyContent'];
  expect(migrationDefaults('button', { authored })).toEqual({ paddingTop: 4, paddingBottom: 4 });
  expect(migrationDefaults('button', { authored, preflight: true })).toEqual({});
  expect(migrationDefaults('button', { preflight: true, authored: ['textAlign'] })).toEqual({
    justifyContent: 'center',
  });
  expect(migrationDefaults('button', { authored: ['padding', 'alignItems'] })).toMatchObject({
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: 6,
    fontSize: '0.875em',
    justifyContent: 'center',
  });
  expect(migrationDefaults('button', { authored: ['borderStyle'] })).not.toHaveProperty('borderStyle');
  expect(migrationDefaults('button', { authored: ['border'] })).not.toHaveProperty('borderStyle');
});

test('headings and paragraphs use relative metrics unless reset or styled', () => {
  for (let level = 1; level <= 6; level++) {
    const tag = 'h' + level;
    expect(migrationDefaults(tag)).toHaveProperty('fontWeight', 'bold');
    expect(migrationDefaults(tag, { preflight: true })).toEqual({});
    expect(migrationDefaults(tag, { authored: ['font-size', 'marginVertical'] })).toEqual({ fontWeight: 'bold' });
  }
  expect(migrationDefaults('h2', { authored: ['fontWeight', 'marginBottom'] })).toEqual({
    fontSize: '1.5em',
    marginTop: '0.83em',
  });
  expect(migrationDefaults('p')).toEqual({ marginTop: '1em', marginBottom: '1em' });
  expect(migrationDefaults('p', { preflight: true, targetDefaults: { fontSize: '0.875rem' } })).toEqual({
    fontSize: 'inherit',
  });
  expect(migrationDefaults('p', { authored: ['margin'] })).toEqual({});
});

test('only content-box fields need a sizing correction', () => {
  expect(migrationDefaults('input')).toEqual({ boxSizing: 'content-box' });
  expect(migrationDefaults('input', { inputType: 'email' })).toEqual({ boxSizing: 'content-box' });
  expect(migrationDefaults('input', { inputType: 'SEARCH' })).toEqual({});
  expect(migrationDefaults('input', { authored: ['boxSizing'] })).toEqual({});
  expect(migrationDefaults('textarea', { preflight: true })).toEqual({});
});

test('React Native compatibility reuses RN_VIEW_COMPAT_DEFAULTS and respects author overrides', () => {
  expect(migrationSources['react-native:View'].defaults).toEqual(RN_VIEW_COMPAT_DEFAULTS);
  expect(migrationDefaults('react-native:View', { display: 'flex', preflight: true })).toEqual(RN_VIEW_COMPAT_DEFAULTS);
  expect(
    migrationDefaults('react-native:View', {
      authored: ['flex', 'position', 'min-width'],
      targetDefaults: { minHeight: 0 },
    }),
  ).toEqual({ alignContent: 'flex-start' });
});

test('row-removal calibration: every row of migrationSources is required and tested', () => {
  const blockTags = [
    'div',
    'main',
    'section',
    'header',
    'footer',
    'nav',
    'aside',
    'article',
    'form',
    'ul',
    'ol',
    'li',
    'label',
  ] as const;

  const cases: Record<string, { context: MigrationContext; expected: Record<string, string | number> }> = {
    ...Object.fromEntries(
      blockTags.map((tag) => [
        tag,
        {
          context: { display: 'flex', preflight: true },
          expected: { flexDirection: 'row' },
        },
      ]),
    ),
    span: {
      context: { display: 'inline-flex', losesInlineSizing: 'normal-flow' },
      expected: { flexDirection: 'row', width: 'fit-content' },
    },
    p: {
      context: {},
      expected: { marginTop: '1em', marginBottom: '1em' },
    },
    h1: {
      context: {},
      expected: { fontSize: '2em', fontWeight: 'bold', marginTop: '0.67em', marginBottom: '0.67em' },
    },
    h2: {
      context: {},
      expected: { fontSize: '1.5em', fontWeight: 'bold', marginTop: '0.83em', marginBottom: '0.83em' },
    },
    h3: {
      context: {},
      expected: { fontSize: '1.17em', fontWeight: 'bold', marginTop: '1em', marginBottom: '1em' },
    },
    h4: {
      context: {},
      expected: { fontSize: '1em', fontWeight: 'bold', marginTop: '1.33em', marginBottom: '1.33em' },
    },
    h5: {
      context: {},
      expected: { fontSize: '0.83em', fontWeight: 'bold', marginTop: '1.67em', marginBottom: '1.67em' },
    },
    h6: {
      context: {},
      expected: { fontSize: '0.67em', fontWeight: 'bold', marginTop: '2.33em', marginBottom: '2.33em' },
    },
    button: {
      context: { losesInlineSizing: 'stretch-column' },
      expected: {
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
        textAlign: 'center',
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'flex-start',
      },
    },
    input: {
      context: {},
      expected: { boxSizing: 'content-box' },
    },
    textarea: {
      context: {},
      expected: { boxSizing: 'content-box' },
    },
    'react-native:View': {
      context: {},
      expected: { ...RN_VIEW_COMPAT_DEFAULTS },
    },
  };

  // Every row in the table must be covered so no row can be silently added or dropped.
  expect(Object.keys(cases).sort()).toEqual(Object.keys(migrationSources).sort());

  // Removing any single row from migrationSources must break its assertion.
  for (const [key, { context, expected }] of Object.entries(cases)) {
    const actual = migrationDefaults(key, context);
    expect(actual, `row "${key}" must produce expected defaults`).toEqual(expected);
    expect(Object.keys(actual).length, `row "${key}" must emit at least one default`).toBeGreaterThan(0);

    const withoutRow = { ...migrationSources };
    delete withoutRow[key];
    expect(
      migrationDefaults(key, context, withoutRow),
      `removing row "${key}" must change migrationDefaults output`,
    ).toEqual({});
  }
});
