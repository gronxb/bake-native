// The Android ABIs BakeNative builds for: the one list the CLI, the generated Gradle module, the
// Hermes and Rust builds (tools/android-abis.ts for the shell scripts) and the AAR read.
// bake-jsi's build.rs cannot import it; android-abis.test.ts compares its names with this list.

export interface AndroidAbi {
  /** Gradle, the NDK's CMake toolchain, `jni/<abi>` in an AAR and `lib/<abi>` in an APK. */
  abi: string;
  /** The Rust target, also the folder of the FormatJS SDK's library. */
  rust: string;
  /** The NDK clang target, without the API level. */
  clang: string;
  /** The NDK sysroot's library folder. */
  sysroot: string;
  /** `Class` and `Machine` of `llvm-readelf --file-header`. */
  elf: { class: string; machine: string };
  /** Phones use it. The others are for emulators only. */
  phone: boolean;
}

export const ANDROID_ABIS: readonly AndroidAbi[] = [
  {
    abi: 'arm64-v8a',
    rust: 'aarch64-linux-android',
    clang: 'aarch64-linux-android',
    sysroot: 'aarch64-linux-android',
    elf: { class: 'ELF64', machine: 'AArch64' },
    phone: true,
  },
  {
    abi: 'armeabi-v7a',
    rust: 'armv7-linux-androideabi',
    clang: 'armv7a-linux-androideabi',
    sysroot: 'arm-linux-androideabi',
    elf: { class: 'ELF32', machine: 'ARM' },
    phone: true,
  },
  {
    abi: 'x86_64',
    rust: 'x86_64-linux-android',
    clang: 'x86_64-linux-android',
    sysroot: 'x86_64-linux-android',
    elf: { class: 'ELF64', machine: 'Advanced Micro Devices X86-64' },
    phone: false,
  },
];

/** The API level the Rust core, the bridge and libbakenative.so are built against (Android 9). */
export const ANDROID_NATIVE_API = 28;

export const ANDROID_ABI_NAMES: readonly string[] = ANDROID_ABIS.map(({ abi }) => abi);

/** The entry of `name`; throws and names the choices when BakeNative does not build for it. */
export function androidAbi(name: string): AndroidAbi {
  const found = ANDROID_ABIS.find(({ abi }) => abi === name);
  if (!found) throw new Error(`Unsupported Android ABI "${name}". Choose from ${ANDROID_ABI_NAMES.join(', ')}.`);
  return found;
}

/** The entries of a list such as `arm64-v8a,armeabi-v7a`, without repeats. */
export function parseAndroidAbis(list: string): AndroidAbi[] {
  const names = list.split(/[\s,]+/).filter(Boolean);
  if (!names.length) throw new Error(`No Android ABI given. Choose from ${ANDROID_ABI_NAMES.join(', ')}.`);
  return [...new Set(names)].map(androidAbi);
}
