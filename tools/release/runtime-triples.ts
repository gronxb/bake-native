import { ANDROID_ABIS } from '../../packages/codegen/src/link/android-abis.ts';

/**
 * The Rust targets of each runtime an app output can contain (third-party.ts writes their notices).
 * apple: tools/build-xcframework/build.ts builds bake-abi with Hermes for each iOS slice.
 */
export const RUNTIME_TRIPLES = {
  apple: ['aarch64-apple-ios', 'aarch64-apple-ios-sim'],
  android: ANDROID_ABIS.map(({ rust }) => rust),
  windows: ['x86_64-pc-windows-msvc'],
};
