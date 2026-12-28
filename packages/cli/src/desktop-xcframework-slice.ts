export function swiftArchitecture(arch: string): string {
  return arch === 'x64' ? 'x86_64' : arch;
}

const arMagic = Buffer.from('!<arch>\n');

/** A universal file can wrap a dylib or an ar archive. Check the selected CPU's bytes. */
export function isStaticArchive(arch: string, length: number, read: (offset: number, size: number) => Buffer) {
  if (length < 8) return false;
  const header = read(0, 8);
  if (header.equals(arMagic)) return true;
  // mach-o/fat.h stores the architecture table in big-endian order, even on Intel.
  const magic = header.readUInt32BE(0);
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) return false;
  const wide = magic === 0xcafebabf;
  const stride = wide ? 32 : 20;
  const count = header.readUInt32BE(4);
  const end = 8 + count * stride;
  if (end > length) return false;
  const cpu = swiftArchitecture(arch) === 'arm64' ? 0x0100000c : 0x01000007;
  for (let pos = 8; pos < end; pos += stride) {
    const row = read(pos, stride);
    if (row.readUInt32BE(0) !== cpu) continue;
    const offset = wide ? Number(row.readBigUInt64BE(8)) : row.readUInt32BE(8);
    const size = wide ? Number(row.readBigUInt64BE(16)) : row.readUInt32BE(12);
    if (offset < end || size < 8 || offset + size > length) return false;
    return read(offset, 8).equals(arMagic);
  }
  return false;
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
