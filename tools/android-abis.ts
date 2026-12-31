#!/usr/bin/env node
// The shared Android ABI list (packages/codegen/src/link/android-abis.ts) for shell scripts:
//   node tools/android-abis.ts api                      the native API level
//   node tools/android-abis.ts abi <list>               the ABIs of a comma or space separated list, checked
//   node tools/android-abis.ts rust|clang|sysroot <list>  their target names, one line
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANDROID_NATIVE_API, parseAndroidAbis } from '../packages/codegen/src/link/android-abis.ts';

export function answer(field: string | undefined, list = ''): string {
  if (field === 'api') return String(ANDROID_NATIVE_API);
  if (field !== 'abi' && field !== 'rust' && field !== 'clang' && field !== 'sysroot')
    throw new Error('usage: android-abis.ts api | abi|rust|clang|sysroot <list>');
  return parseAndroidAbis(list)
    .map((entry) => entry[field])
    .join(' ');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(answer(process.argv[2], process.argv.slice(3).join(' ')));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
