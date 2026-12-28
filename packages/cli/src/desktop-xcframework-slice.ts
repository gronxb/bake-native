export function swiftArchitecture(arch: string): string {
  return arch === 'x64' ? 'x86_64' : arch;
}

function member(value: unknown, key: string): string {
  if (
    typeof value !== 'string' ||
    /[\\:\0]/.test(value) ||
    value.split('/').some((part) => !part || part === '.' || part === '..') ||
    (key === 'LibraryIdentifier' && value.includes('/'))
  ) {
    throw new Error(`expected a relative XCFramework ${key} inside its parent`);
  }
  return value;
}

/** The identifier is a directory name. Only the platform and architecture metadata select a slice. */
export function macArchiveSlice(plist: unknown, arch: string) {
  const cpu = swiftArchitecture(arch);
  if (cpu !== 'arm64' && cpu !== 'x86_64') throw new Error(`unsupported macOS architecture ${cpu}`);
  if (
    !plist ||
    typeof plist !== 'object' ||
    !('AvailableLibraries' in plist) ||
    !Array.isArray(plist.AvailableLibraries)
  ) {
    throw new Error('invalid XCFramework Info.plist: expected AvailableLibraries');
  }
  const matches = plist.AvailableLibraries.filter(
    (lib) =>
      lib?.SupportedPlatform === 'macos' &&
      lib.SupportedPlatformVariant === undefined &&
      Array.isArray(lib.SupportedArchitectures) &&
      lib.SupportedArchitectures.includes(cpu),
  );
  if (matches.length !== 1) throw new Error(`expected one macOS ${cpu} slice, found ${matches.length}`);
  const [lib] = matches;
  const archive = member(lib.LibraryPath, 'LibraryPath');
  if (!archive.endsWith('.a')) throw new Error(`expected a static .a archive, found ${archive}`);
  return {
    directory: member(lib.LibraryIdentifier, 'LibraryIdentifier'),
    archive,
    headers: member(lib.HeadersPath, 'HeadersPath'),
  };
}
