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

/// CSS Fonts 4 §5.2 font-weight matching for a single family's style-filtered candidates.
/// Returns all matching faces with identical best descriptor range (segmented unicode-range faces),
/// ordered last-declared first per CSS Fonts 4 §4.5.
func matchCssFontFaces(
  candidates: [BakeFontFaceRule],
  targetWeight: Int,
  italic: Bool
) -> [BakeFontFaceRule] {
  guard !candidates.isEmpty else { return [] }
  // Step 1: font-style matching (exact italic preference, else fallback).
  let styleExact = candidates.filter { $0.italic == italic }
  let pool = styleExact.isEmpty ? candidates : styleExact
  let w = max(1, min(1000, targetWeight))

  // Step 2: font-weight matching (CSS Fonts 4 §5.2 step 4d).
  let directHits = pool.filter { w >= $0.weightMin && w <= $0.weightMax }
  if !directHits.isEmpty {
    return directHits.sorted { $0.order > $1.order }
  }

  func dist(_ rule: BakeFontFaceRule) -> Int {
    if w < rule.weightMin { return rule.weightMin - w }
    if w > rule.weightMax { return w - rule.weightMax }
    return 0
  }

  let best: BakeFontFaceRule?
  if w >= 400 && w <= 500 {
    best = pool.filter { $0.weightMin >= w && $0.weightMin <= 500 }.min(by: { $0.weightMin < $1.weightMin })
      ?? pool.filter { $0.weightMax < w }.max(by: { $0.weightMax < $1.weightMax })
      ?? pool.filter { $0.weightMin > 500 }.min(by: { $0.weightMin < $1.weightMin })
  } else if w < 400 {
    best = pool.filter { $0.weightMax < w }.max(by: { $0.weightMax < $1.weightMax })
      ?? pool.filter { $0.weightMin > w }.min(by: { $0.weightMin < $1.weightMin })
  } else {
    best = pool.filter { $0.weightMin > w }.min(by: { $0.weightMin < $1.weightMin })
      ?? pool.filter { $0.weightMax < w }.max(by: { $0.weightMax < $1.weightMax })
  }
  guard let winner = best ?? pool.min(by: { dist($0) < dist($1) }) else { return [] }
  return pool
    .filter { $0.weightMin == winner.weightMin && $0.weightMax == winner.weightMax }
    .sorted { $0.order > $1.order }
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
