import { expect, test } from 'vitest';
import { migrationDefaults } from './migrate-defaults.ts';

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

test('React Native compatibility is explicit and respects author overrides', () => {
  expect(migrationDefaults('react-native:View', { display: 'flex', preflight: true })).toEqual({
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
    alignContent: 'flex-start',
    borderWidth: 0,
    borderStyle: 'solid',
    borderColor: '#000000',
  });
  expect(
    migrationDefaults('react-native:View', {
      authored: ['flex', 'position', 'min-width', 'border'],
      targetDefaults: { minHeight: 0 },
    }),
  ).toEqual({ alignContent: 'flex-start' });
});
