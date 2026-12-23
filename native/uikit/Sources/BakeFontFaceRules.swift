import CBakeNativeRust
import Foundation

/// Pure descriptor for a bundled `@font-face` rule parsed from `manifest.json`.
struct BakeFontFaceRule: Equatable {
  let family: String
  let familyLower: String
  let weightMin: Int
  let weightMax: Int
  let italic: Bool
  let unicodeRanges: [ClosedRange<UInt32>]
  let fileURL: URL?
  let isVariable: Bool
  let order: Int

  func coversCodePoint(_ cp: UInt32) -> Bool {
    if unicodeRanges.isEmpty { return true }
    for r in unicodeRanges {
      if r.contains(cp) { return true }
    }
    return false
  }
}

/// Parses a CSS `font-weight` descriptor (`"400"`, `"700"`, `"100 900"`, `"bold"`, `"normal"`).
func parseCssFontWeightRange(_ raw: String?) -> (Int, Int) {
  guard let raw else { return (400, 400) }
  let tokens = raw.split(whereSeparator: { $0.isWhitespace }).map(String.init)
  guard !tokens.isEmpty else { return (400, 400) }
  func parseOne(_ tok: String) -> Int? {
    switch tok.lowercased() {
    case "normal": return 400
    case "bold": return 700
    default:
      guard let v = Double(tok), v.isFinite else { return nil }
      return max(1, min(1000, Int(v.rounded())))
    }
  }
  guard let first = parseOne(tokens[0]) else { return (400, 400) }
  let second = tokens.count > 1 ? (parseOne(tokens[1]) ?? first) : first
  return (min(first, second), max(first, second))
}

/// Extracts `unicode-range` codepoint intervals from an `@font-face` CSS declaration string.
func parseCssUnicodeRanges(_ css: String?) -> [ClosedRange<UInt32>] {
  guard let css, !css.isEmpty else { return [] }
  guard let range = css.range(of: #"unicode-range\s*:\s*([^;]+)"#, options: [.regularExpression, .caseInsensitive]) else {
    return []
  }
  let matched = String(css[range])
  guard let colonIdx = matched.firstIndex(of: ":") else { return [] }
  let raw = matched[matched.index(after: colonIdx)...]
  var out: [ClosedRange<UInt32>] = []
  for part in raw.split(separator: ",") {
    let tok = part.trimmingCharacters(in: .whitespacesAndNewlines)
    guard tok.count >= 3 else { continue }
    let lower = tok.lowercased()
    guard lower.hasPrefix("u+") else { continue }
    let body = String(lower.dropFirst(2))
    if let dash = body.firstIndex(of: "-") {
      let loStr = String(body[..<dash])
      let hiStr = String(body[body.index(after: dash)...])
      if let lo = UInt32(loStr, radix: 16), let hi = UInt32(hiStr, radix: 16), lo <= hi {
        out.append(lo...hi)
      }
    } else if body.contains("?") {
      let loStr = body.replacingOccurrences(of: "?", with: "0")
      let hiStr = body.replacingOccurrences(of: "?", with: "f")
      if let lo = UInt32(loStr, radix: 16), let hi = UInt32(hiStr, radix: 16), lo <= hi {
        out.append(lo...hi)
      }
    } else if let cp = UInt32(body, radix: 16) {
      out.append(cp...cp)
    }
  }
  return out
}

/// Splits a comma-delimited CSS `font-family` stack, stripping outer quotes and whitespace.
func parseCssFamilyList(_ csv: String?) -> [String] {
  guard let csv, !csv.isEmpty else { return [] }
  let quoteSet = CharacterSet(charactersIn: "\"'").union(.whitespacesAndNewlines)
  return csv.split(separator: ",").compactMap { part in
    let cleaned = part.trimmingCharacters(in: quoteSet)
    return cleaned.isEmpty ? nil : cleaned
  }
}

/// The indices of `faces` that draw `weight` and `italic`, last declared first. The rule is the
/// core's (CSS Fonts 4), as on every other host.
func bakeMatchFontFaces(_ faces: [BakeNativeFontFace], weight: Int, italic: Bool) -> [Int] {
  var out = [Int](repeating: 0, count: faces.count)
  let count = bake_native_match_font_faces(faces, faces.count, UInt16(max(1, min(1000, weight))), italic ? 1 : 0, &out)
  return Array(out.prefix(count))
}

/// The faces of one family that draw a style, last declared first (faces that share their
/// descriptors split the characters by `unicode-range`).
func matchCssFontFaces(
  candidates: [BakeFontFaceRule],
  targetWeight: Int,
  italic: Bool
) -> [BakeFontFaceRule] {
  let declared = candidates.sorted { $0.order < $1.order }
  let faces = declared.map {
    BakeNativeFontFace(
      weight_min: UInt16($0.weightMin), weight_max: UInt16($0.weightMax), italic: $0.italic ? 1 : 0, width_class: 0,
      width_percent: 0
    )
  }
  return bakeMatchFontFaces(faces, weight: targetWeight, italic: italic).map { declared[$0] }
}

/// Manifest JSON representation of `manifest.json#fonts`.
private struct ManifestFontSource: Decodable {
  let url: String?
  let local: String?
}

private struct ManifestFontEntry: Decodable {
  let family: String?
  let weight: String?
  let style: String?
  let sources: [ManifestFontSource]?
  let css: String?
}

private struct ManifestFontsRoot: Decodable {
  let fonts: [ManifestFontEntry]?
}

/// The `@font-face` rules of a `manifest.json`, in its order. A face without a file is left out.
/// `fileAt` gives the file at a path of the bundle, or nil.
func parseManifestFontFaces(_ manifest: Data, fileAt: (String) -> URL?) -> [BakeFontFaceRule] {
  let entries = (try? JSONDecoder().decode(ManifestFontsRoot.self, from: manifest))?.fonts ?? []
  return entries.enumerated().compactMap { idx, entry in
    guard let family = entry.family?.trimmingCharacters(in: .whitespacesAndNewlines), !family.isEmpty else { return nil }
    let (weightMin, weightMax) = parseCssFontWeightRange(entry.weight)
    let style = (entry.style ?? "").lowercased()
    var found: URL?
    for source in entry.sources ?? [] where found == nil {
      guard let path = source.url, !path.isEmpty else { continue }
      found = fileAt(path.hasPrefix("./") ? String(path.dropFirst(2)) : path)
    }
    guard let fileURL = found else { return nil }
    return BakeFontFaceRule(
      family: family,
      familyLower: family.lowercased(),
      weightMin: weightMin,
      weightMax: weightMax,
      italic: style.contains("italic") || style.contains("oblique"),
      unicodeRanges: parseCssUnicodeRanges(entry.css),
      fileURL: fileURL,
      isVariable: weightMax > weightMin,
      order: idx
    )
  }
}
