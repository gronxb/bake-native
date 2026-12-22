/** What `bake` says on a computer for which no bake-css-lint is shipped: which one it is, and the
 *  two ways to get on. `platform`: `<process.platform>-<process.arch>`. */
export function missingLinter(platform: string, supported: readonly string[], version: string): string {
  const windows = platform.startsWith('win32-');
  const docker = platform === 'linux-arm64' ? ' With Docker on an Apple silicon Mac, add --platform linux/amd64.' : '';
  const setEnv = windows
    ? '$env:BAKE_CSS_LINT = "$PWD\\native\\rust\\target\\release\\bake-css-lint.exe"'
    : 'export BAKE_CSS_LINT="$PWD/native/rust/target/release/bake-css-lint"';
  return [
    `bake-native ${version} ships no bake-css-lint for ${platform}, and every build needs it. Do one of these:`,
    `1. Build on a supported platform: ${supported.join(', ')}.${docker}`,
    `2. Build bake-css-lint from the source of this release with Git and Rust (https://rustup.rs)${windows ? ', in PowerShell' : ''}:`,
    `     git clone --depth 1 --branch v${version} https://github.com/gronxb/bake-native.git`,
    '     cd bake-native',
    '     cargo build --release --locked --manifest-path native/rust/Cargo.toml -p bake-css-lint',
    `     ${setEnv}`,
    '   Then build your app in the same terminal. A native app also needs hermesc: set BAKE_HERMESC to one for this platform.',
  ].join('\n');
}
