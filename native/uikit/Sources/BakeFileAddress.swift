import Foundation

/// What a `file:` address means, and the address of a path: WHATWG URL, but an address that could reach another file
/// than the one it was made for is refused. Native modules read and write their addresses here. `tests/conformance/file-address/cases.json` has the cases of every host; the Rust hosts have the
/// same in `bake-services/src/file_address.rs`.
public enum BakeFileAddress {
  /// Why there is no path or no address. Its `localizedDescription` says what to write.
  public struct Refused: LocalizedError, Equatable {
    let message: String
    init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
  }

  /// The URL parser drops spaces and control characters before an address. No other file can be meant by them.
  private static func trimmed(_ address: String) -> Substring.UTF8View {
    address.utf8.drop { $0 <= 0x20 }
  }

  /// Whether `text` starts with the scheme `file:`. `path(of:)` says whether it is a good address.
  public static func isAddress(_ text: String) -> Bool {
    let scheme = trimmed(text).prefix(5)
    return scheme.count == 5 && zip(scheme, "file:".utf8).allSatisfy {
      $0 == $1 || ((UInt8(ascii: "A")...UInt8(ascii: "Z")).contains($0) && $0 | 0x20 == $1)
    }
  }

  /// Why `source` is refused, or nil when it is taken or no `file:` address.
  static func refusal(of source: String) -> String? {
    guard isAddress(source) else { return nil }
    do {
      _ = try path(of: source)
      return nil
    } catch {
      return (error as? Refused).map { "\($0.message): \(source)" }
    }
  }

  /// The path that a `file:` address names.
  public static func path(of address: String) throws -> String {
    guard isAddress(address) else { throw Refused("not a file: address") }
    let rest = trimmed(address).dropFirst(5)
    for byte in rest {
      switch byte {
      case UInt8(ascii: "#"), UInt8(ascii: "?"): throw Refused("write # as %23, ? as %3F")
      case UInt8(ascii: "\\"): throw Refused("write \\ as %5C")
      // The URL parser drops these without a word.
      case UInt8(ascii: "\t"): throw Refused("write a tab as %09")
      case UInt8(ascii: "\n"): throw Refused("write a line break as %0A")
      case UInt8(ascii: "\r"): throw Refused("write a line break as %0D")
      case 0: throw Refused("a name cannot have a NUL (%00)")
      default: break
      }
    }
    if let last = rest.last, last <= 0x20 { throw Refused("write a space at the end as %20") }

    var names: [[UInt8]] = []
    var drive = false
    let segments = try pathPart(of: rest).split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false).dropFirst()
    for (index, segment) in zip(segments.indices, segments) {
      // The URL standard finds the dots before it decodes a name.
      let dots = String(decoding: segment, as: UTF8.self).replacingOccurrences(of: "%2E", with: ".", options: .caseInsensitive)
      if dots == "." || dots == ".." {
        if dots == "..", names.count > (drive ? 1 : 0) { names.removeLast() }
        if index == segments.endIndex - 1 { names.append([]) }
      } else if names.isEmpty, isDrive(Array(segment)) {
        names.append([segment.first!, UInt8(ascii: ":")])
        drive = true
      } else {
        names.append(try decode(segment))
      }
    }
    guard let path = String(validatingUTF8: names.flatMap { [UInt8(ascii: "/")] + $0 }.map(CChar.init(bitPattern:)) + [0]) else {
      throw Refused("the % signs are not UTF-8 text")
    }
    return path
  }

  /// The `file:` address of `path`, or an error that says why there is none.
  public static func address(of path: String) throws -> String {
    guard path.utf8.first == UInt8(ascii: "/") else { throw Refused("write an absolute path") }
    if path.utf8.contains(0) { throw Refused("a name cannot have a NUL") }
    let names = path.utf8.split(separator: UInt8(ascii: "/"))
    if names.contains(where: { $0.elementsEqual(".".utf8) || $0.elementsEqual("..".utf8) }) {
      throw Refused("write the path without . or .. in it")
    }
    let hex = Array("0123456789ABCDEF".utf8)
    var address = Array("file://".utf8)
    address.reserveCapacity(path.utf8.count + 16)
    for byte in path.utf8 {
      if (0x21...0x7E).contains(byte) && !encoded.contains(byte) {
        address.append(byte)
      } else {
        address += [UInt8(ascii: "%"), hex[Int(byte >> 4)], hex[Int(byte & 15)]]
      }
    }
    return String(decoding: address, as: UTF8.self)
  }

  /// What a native module gives to an app for `path`: its address, or the path itself when it has none, as one with
  /// `..`, where a link can lead elsewhere. Every reader here takes both.
  public static func addressOrPath(of path: String) -> String {
    (try? address(of: path)) ?? path
  }

  /// `path` as a URL with the same bytes in its names. `URL(fileURLWithPath:)` writes an é as an e and an accent, so
  /// the address that an app gets back would differ from the one that it gave. A `/` at the end means a folder.
  public static func url(of path: String) -> URL {
    (try? address(of: path)).flatMap(URL.init(string:)) ?? URL(fileURLWithPath: path, isDirectory: path.hasSuffix("/"))
  }

  /// What the URL standard encodes in a path, and five signs that it leaves: `%` starts a code, `\` is a `/` there, it
  /// reads a first name `C|` as the drive `C:`, and a `[` or `]` is not valid. `URL(string:)` takes one by encoding
  /// every `%` again, so it names another file.
  private static let encoded = Array("\"#%<>?[\\]^`{|}".utf8)

  /// The part behind the host, which can only be this device.
  private static func pathPart(of rest: Substring.UTF8View) throws -> Substring.UTF8View {
    let form = Refused("write file:/// and an absolute path")
    let slash = UInt8(ascii: "/")
    guard rest.first == slash else { throw form }
    guard rest.dropFirst().first == slash else { return rest }
    let behind = rest.dropFirst(2)
    let host = String(decoding: behind.prefix { $0 != slash }, as: UTF8.self)
    // The URL standard takes a drive there as the first name of the path.
    if isDrive(Array(host.utf8)) { return rest.dropFirst() }
    guard host.isEmpty || host.lowercased() == "localhost" else {
      throw Refused("a file: address cannot name another host")
    }
    let path = behind.dropFirst(host.utf8.count)
    guard !path.isEmpty else { throw form }
    return path
  }

  /// The URL standard keeps a first name like `C:` on every system, but not one with a `%` code, like `C%3A`.
  private static func isDrive(_ name: [UInt8]) -> Bool {
    name.count == 2 && (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(name[0] | 0x20)
      && (name[1] == UInt8(ascii: ":") || name[1] == UInt8(ascii: "|"))
  }

  private static func decode(_ segment: Substring.UTF8View) throws -> [UInt8] {
    let bytes = Array(segment)
    guard bytes.contains(UInt8(ascii: "%")) else { return bytes }
    var out: [UInt8] = []
    out.reserveCapacity(bytes.count)
    var i = 0
    while i < bytes.count {
      guard bytes[i] == UInt8(ascii: "%"), i + 2 < bytes.count,
            let high = hex(bytes[i + 1]), let low = hex(bytes[i + 2]) else {
        out.append(bytes[i])
        i += 1
        continue
      }
      let byte = high << 4 | low
      if byte == 0 { throw Refused("a name cannot have a NUL (%00)") }
      if byte == UInt8(ascii: "/") { throw Refused("a name cannot have a / (%2F)") }
      out.append(byte)
      i += 3
    }
    return out
  }

  private static func hex(_ byte: UInt8) -> UInt8? {
    switch byte {
    case UInt8(ascii: "0")...UInt8(ascii: "9"): return byte - UInt8(ascii: "0")
    case UInt8(ascii: "a")...UInt8(ascii: "f"): return byte - UInt8(ascii: "a") + 10
    case UInt8(ascii: "A")...UInt8(ascii: "F"): return byte - UInt8(ascii: "A") + 10
    default: return nil
    }
  }
}
