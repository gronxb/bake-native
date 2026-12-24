import assert from 'node:assert/strict';
import { test } from 'vitest';
import { intlLibrarySymbolIssues } from './packed-intl-library.ts';

const own = '0000000000001f30 T bake_app_install_intl\n0000000000000a10 R bake_app_intl_jsi\n';

test('an Intl library shows its two names and needs no JSI of the host', () => {
  assert.deepEqual(intlLibrarySymbolIssues(`                 U malloc\n${own}`), []);
  assert.deepEqual(intlLibrarySymbolIssues(own.replaceAll(' bake_', ' _bake_')), []);
});

test('a missing name, a needed and a shown JSI symbol are each reported', () => {
  assert.deepEqual(intlLibrarySymbolIssues(own.split('\n')[0]!), [
    'the Intl library does not export bake_app_intl_jsi',
  ]);
  const jsi = '_ZN8facebook3jsi5ValueD1Ev';
  assert.deepEqual(intlLibrarySymbolIssues(`${own} U ${jsi}\n`), [`the Intl library needs the JSI symbol ${jsi}`]);
  assert.deepEqual(intlLibrarySymbolIssues(`${own}0010 W ${jsi}\n`), [
    `the Intl library exports the JSI symbol ${jsi}`,
  ]);
});

// Clang with GCC's C++ library shows these comparisons of a hash map's iterators whatever the visibility flags are.
test('a comparison of the C++ library that only names a JSI type is not a JSI symbol', () => {
  const iterator = '14_Node_iteratorISt4pairIKN8facebook3jsi4UUIDES1_IPKvPFvS7_EEELb0ELb0EEESE_';
  for (const name of [`_ZNSt8__detaileqERKNS_${iterator}`, `_ZNSt8__detailneERKNS_${iterator}`]) {
    assert.deepEqual(intlLibrarySymbolIssues(`${own}0010 W ${name}\n`), []);
    assert.deepEqual(intlLibrarySymbolIssues(`${own} U ${name}\n`), [`the Intl library needs the JSI symbol ${name}`]);
  }
  const other = '_ZNSt10shared_ptrIN8facebook3jsi8FunctionEED1Ev';
  assert.deepEqual(intlLibrarySymbolIssues(`${own}0010 W ${other}\n`), [
    `the Intl library exports the JSI symbol ${other}`,
  ]);
});
