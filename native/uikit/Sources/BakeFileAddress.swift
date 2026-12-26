import Foundation

/// What a `file:` address means: WHATWG URL, but an address that could reach another file than the one it was made
/// for is refused. `tests/conformance/file-address/cases.json` has the cases of every host; the Rust hosts have the
/// same reader in `bake-services/src/file_address.rs`.
enum BakeFileAddress {
  struct Refused: Error, Equatable {
    let message: String
    init(_ message: String) { self.message = message }
  }

  /// The URL parser drops spaces and control characters before an address. No other file can be meant by them.
  private static func trimmed(_ address: String) -> Substring.UTF8View {
    address.utf8.drop { $0 <= 0x20 }
  }

  /// Whether `address` is for `path(of:)`. Everything else is a plain path or has another scheme.
  static func isOne(_ address: String) -> Bool {
    let scheme = trimmed(address).prefix(5)
    return scheme.count == 5 && zip(scheme, "file:".utf8).allSatisfy { ($0 | 0x20) == $1 || $0 == $1 }
  }

  /// Why `source` is refused, or nil when it is taken or no `file:` address.
  static func refusal(of source: String) -> String? {
    guard isOne(source) else { return nil }
    do {
      _ = try path(of: source)
      return nil
    } catch {
      return (error as? Refused).map { "\($0.message): \(source)" }
    }
  }

  /// The path that a `file:` address names.
  static func path(of address: String) throws -> String {
    guard isOne(address) else { throw Refused("not a file: address") }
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
    let segments = try pathPart(of: rest).split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false).dropFirst()
    for (index, segment) in zip(segments.indices, segments) {
      // The URL standard finds the dots before it decodes a name.
      let dots = String(decoding: segment, as: UTF8.self).replacingOccurrences(of: "%2E", with: ".", options: .caseInsensitive)
      if dots == "." || dots == ".." {
        if dots == "..", !(names.count == 1 && isDrive(names[0])) { _ = names.popLast() }
        if index == segments.endIndex - 1 { names.append([]) }
      } else if names.isEmpty, isDrive(Array(segment)) {
        names.append([segment.first!, UInt8(ascii: ":")])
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
  static func address(of path: String) throws -> String {
    "file://" + path
  }

  /// The part behind the host, which can only be this device.
  private static func pathPart(of rest: Substring.UTF8View) throws -> Substring.UTF8View {
    let form = Refused("write file:/// and an absolute path")
    let slash = UInt8(ascii: "/")
    guard rest.first == slash else { throw form }
    guard rest.dropFirst().first == slash else { return rest }
    let behind = rest.dropFirst(2)
    let host = String(decoding: behind.prefix { $0 != slash }, as: UTF8.self)
    guard host.isEmpty || host.lowercased() == "localhost" else {
      throw Refused("a file: address cannot name another host")
    }
    let path = behind.dropFirst(host.utf8.count)
    guard !path.isEmpty else { throw form }
    return path
  }

  /// The URL standard keeps a first name like `C:` on every system.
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
