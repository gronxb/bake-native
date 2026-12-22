import CoreGraphics
import CoreText
import Foundation
#if canImport(UIKit)
import UIKit
#endif

let bakeFontSynthesisWeight: UInt8 = 1
let bakeFontSynthesisStyle: UInt8 = 2
let bakeFontSynthesisAll: UInt8 = bakeFontSynthesisWeight | bakeFontSynthesisStyle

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

/// Loads `@font-face` rules from `<bundleDir>/manifest.json` using CoreText
/// (`CTFontManagerCreateFontDescriptorsFromData`, supporting `.ttf`, `.otf`, `.woff`, `.woff2`
/// and variable `wght` axes via `kCTFontVariationAttribute`).
@MainActor
final class BakeFontFaceRegistry {
  static let shared = BakeFontFaceRegistry()

  private var rulesByFamily: [String: [BakeFontFaceRule]] = [:]
  private var descriptorCache: [String: CTFontDescriptor] = [:]
  private var missingDescriptors: Set<String> = []
  private var ctFontCache: [String: CTFont] = [:]
  private var glyphCoverageCache: [String: Bool] = [:]
  private var registeredBundlePath: String?
  private var lastFamilies: (csv: String, names: [String])?

  // Layout probes the same inherited stack at multiple widths and font sizes.
  private func families(_ csv: String) -> [String] {
    if let lastFamilies, lastFamilies.csv == csv { return lastFamilies.names }
    let names = parseCssFamilyList(csv)
    lastFamilies = (csv, names)
    return names
  }

  /// Resets and parses `manifest.json#fonts` from `bundleDirectory`.
  func registerManifest(in bundleDirectory: URL?) {
    let path = bundleDirectory?.standardizedFileURL.path
    if path == registeredBundlePath { return }
    registeredBundlePath = path
    BakeTextLines.shared.clear()
    BakePreparedText.shared.reset()
    rulesByFamily.removeAll(keepingCapacity: true)
    ctFontCache.removeAll(keepingCapacity: true)
    glyphCoverageCache.removeAll(keepingCapacity: true)

    guard let bundleDirectory else { return }
    let manifestURL = bundleDirectory.appendingPathComponent("manifest.json")
    guard let data = try? Data(contentsOf: manifestURL),
          let decoded = try? JSONDecoder().decode(ManifestFontsRoot.self, from: data),
          let entries = decoded.fonts,
          !entries.isEmpty
    else { return }

    registerEntries(entries, bundleDirectory: bundleDirectory)
  }

  private func registerEntries(_ entries: [ManifestFontEntry], bundleDirectory: URL) {
    for (idx, entry) in entries.enumerated() {
      guard let rawFamily = entry.family?.trimmingCharacters(in: .whitespacesAndNewlines),
            !rawFamily.isEmpty
      else { continue }
      let (wMin, wMax) = parseCssFontWeightRange(entry.weight)
      let isItalic = (entry.style ?? "").lowercased().contains("italic")
        || (entry.style ?? "").lowercased().contains("oblique")
      let ranges = parseCssUnicodeRanges(entry.css)

      var resolvedURL: URL?
      if let sources = entry.sources {
        for src in sources {
          if let rel = src.url, !rel.isEmpty {
            let trimmed = rel.hasPrefix("./") ? String(rel.dropFirst(2)) : rel
            let candidate = bundleDirectory.appendingPathComponent(trimmed)
            if FileManager.default.fileExists(atPath: candidate.path) {
              resolvedURL = candidate
              break
            }
          }
        }
      }
      guard let fileURL = resolvedURL else { continue }
      let isVariable = wMax > wMin
      let rule = BakeFontFaceRule(
        family: rawFamily,
        familyLower: rawFamily.lowercased(),
        weightMin: wMin,
        weightMax: wMax,
        italic: isItalic,
        unicodeRanges: ranges,
        fileURL: fileURL,
        isVariable: isVariable,
        order: idx
      )
      rulesByFamily[rule.familyLower, default: []].append(rule)
    }
  }

  /// CSS generic families a platform font answers (`monospace`, `serif`), so an explicit
  /// `font-family: monospace` is not drawn in the default sans-serif face.
  private static func isExplicitGenericFamily(_ lower: String) -> Bool {
    lower == "monospace" || lower == "ui-monospace" || lower == "serif" || lower == "ui-serif"
  }

  /// The installed face for a CSS generic family (Menlo / Times New Roman, present on iOS and
  /// macOS), with bold (CSS weight >= 600) and italic applied as symbolic traits. CoreText only, so
  /// the shared Apple sources build for both UIKit and AppKit.
  static func resolveGenericFont(
    lower: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    fontVariantNumeric: UInt8 = 0
  ) -> CTFont? {
    let names: [String]
    switch lower {
    case "monospace", "ui-monospace": names = ["Menlo-Regular", "Courier"]
    case "serif", "ui-serif": names = ["TimesNewRomanPSMT", "Times-Roman"]
    default: return nil
    }
    let safeSize = max(1, size)
    var base: CTFont?
    for name in names {
      let candidate = CTFontCreateWithName(name as CFString, safeSize, nil)
      if (CTFontCopyPostScriptName(candidate) as String) == name {
        base = candidate
        break
      }
    }
    guard var font = base else { return nil }
    var traits: CTFontSymbolicTraits = []
    if weight >= 600 { traits.insert(.traitBold) }
    if italic { traits.insert(.traitItalic) }
    if !traits.isEmpty, let styled = CTFontCreateCopyWithSymbolicTraits(font, safeSize, nil, traits, traits) {
      font = styled
    }
    if fontVariantNumeric != 0 {
      font = BakeTextTypography.applyingFontVariantNumeric(fontVariantNumeric, to: font)
    }
    return font
  }

  /// True when `familiesCSV` resolves to a declared `@font-face` that differs from `defaultFamily`
  /// (either as the primary family, or as a fallback `@font-face` needed for non-ASCII text such as
  /// Hebrew/Arabic in `["Bake Parity Sans", "Bake Parity Hebrew"]`), or names a generic family
  /// (`monospace`, `serif`) before the default one.
  func hasCustomMatch(familiesCSV: String, defaultFamily: String?, text: String? = nil) -> Bool {
    guard !familiesCSV.isEmpty else { return false }
    let families = families(familiesCSV)
    let defLower = defaultFamily?.lowercased()
    var sawDefault = false
    for fam in families {
      let lower = fam.lowercased()
      if let rules = rulesByFamily[lower], !rules.isEmpty {
        if let defLower, lower == defLower {
          sawDefault = true
          continue
        }
        if !sawDefault { return true }
        if let t = text {
          if t.unicodeScalars.contains(where: { $0.value > 0x7F }) { return true }
        } else {
          return true
        }
      } else if Self.isExplicitGenericFamily(lower) {
        if !sawDefault { return true }
      } else if let defLower, lower == defLower {
        sawDefault = true
      } else if lower == "system-ui" || lower == "sans-serif" || lower == "-apple-system" {
        return false
      } else if !sawDefault, Self.resolveInstalledPlatformFont(family: fam, size: 12) != nil {
        return true
      }
    }
    return false
  }

  /// Loads and caches the CoreText `CTFontDescriptor` for a bundled font file (`.ttf`/`.otf`/`.woff`/`.woff2`).
  private func loadDescriptor(for url: URL) -> CTFontDescriptor? {
    let key = url.standardizedFileURL.path
    if let cached = descriptorCache[key] { return cached }
    if missingDescriptors.contains(key) { return nil }
    guard let data = try? Data(contentsOf: url),
          let arr = CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor],
          let first = arr.first
    else {
      missingDescriptors.insert(key)
      return nil
    }
    descriptorCache[key] = first
    return first
  }

  /// Creates a `CTFont` for `rule` at `size`, clamping `wght` for variable faces, applying
  /// synthetic oblique only when allowed by `synthesis`, and attaching `font-variant-numeric` features.
  func makeCTFont(
    for rule: BakeFontFaceRule,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    synthesis: UInt8,
    fontVariantNumeric: UInt8 = 0
  ) -> CTFont? {
    guard let url = rule.fileURL, let baseDesc = loadDescriptor(for: url) else { return nil }
    let safeSize = max(1, size)
    let clampedWeight = rule.isVariable
      ? max(rule.weightMin, min(rule.weightMax, Int(weight)))
      : rule.weightMin
    let applyOblique = italic && !rule.italic && (synthesis & bakeFontSynthesisStyle) != 0
    let numericBits = fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    let cacheKey = "\(url.path)|\(safeSize.bitPattern)|\(clampedWeight)|\(applyOblique ? 1 : 0)|\(numericBits)"
    if let cached = ctFontCache[cacheKey] { return cached }

    var desc = baseDesc
    var attrs: [CFString: Any] = [:]
    if rule.isVariable {
      // 'wght' OpenType variation axis tag = 0x77676874
      let wghtTag = NSNumber(value: 0x7767_6874 as UInt32)
      attrs[kCTFontVariationAttribute] = [wghtTag: NSNumber(value: Double(clampedWeight))]
    }
    if numericBits != 0 {
      let features = BakeTextTypography.ctFeatureSettings(for: numericBits)
      if !features.isEmpty {
        attrs[kCTFontFeatureSettingsAttribute] = features
      }
    }
    if !attrs.isEmpty {
      desc = CTFontDescriptorCreateCopyWithAttributes(baseDesc, attrs as CFDictionary)
    }

    let font: CTFont
    if applyOblique {
      // CSS synthetic oblique shear (~14 deg, matching Blink/Skia skewX(-0.25)).
      var matrix = CGAffineTransform(a: 1, b: 0, c: 0.249328, d: 1, tx: 0, ty: 0)
      font = CTFontCreateWithFontDescriptor(desc, safeSize, &matrix)
    } else {
      font = CTFontCreateWithFontDescriptor(desc, safeSize, nil)
    }
    if ctFontCache.count >= 512 {
      ctFontCache.removeAll(keepingCapacity: true)
    }
    ctFontCache[cacheKey] = font
    return font
  }

  /// Checks whether `font` has a glyph for Unicode scalar `cp`.
  private func hasGlyph(font: CTFont, filePath: String, scalar: Unicode.Scalar) -> Bool {
    let key = "\(filePath)|\(scalar.value)"
    if let cached = glyphCoverageCache[key] { return cached }
    var utf16 = Array(String(scalar).utf16)
    var glyphs = [CGGlyph](repeating: 0, count: utf16.count)
    let ok = CTFontGetGlyphsForCharacters(font, &utf16, &glyphs, utf16.count)
    if glyphCoverageCache.count >= 8192 {
      glyphCoverageCache.removeAll(keepingCapacity: true)
    }
    glyphCoverageCache[key] = ok
    return ok
  }

  /// Builds the ordered fallback chain for `familiesCSV` at `(weight, italic)`.
  private func resolvedChain(
    familiesCSV: String,
    weight: UInt16,
    italic: Bool
  ) -> [(rule: BakeFontFaceRule?, platformFamily: String?)] {
    var chain: [(BakeFontFaceRule?, String?)] = []
    for fam in families(familiesCSV) {
      let lower = fam.lowercased()
      if let candidates = rulesByFamily[lower], !candidates.isEmpty {
        for r in matchCssFontFaces(candidates: candidates, targetWeight: Int(weight), italic: italic) {
          chain.append((r, nil))
        }
      } else {
        chain.append((nil, fam))
      }
    }
    return chain
  }

  /// Resolves an installed non-generic platform font family without silent system-font fallback.
  private static func resolveInstalledPlatformFont(
    family: String,
    size: CGFloat,
    fontVariantNumeric: UInt8 = 0
  ) -> CTFont? {
    let attrs: [CFString: Any] = [kCTFontFamilyNameAttribute: family]
    let desc = CTFontDescriptorCreateWithAttributes(attrs as CFDictionary)
    guard var matched = CTFontDescriptorCreateMatchingFontDescriptor(desc, nil) else { return nil }
    if fontVariantNumeric != 0 {
      matched = BakeTextTypography.applyingFontVariantNumeric(fontVariantNumeric, to: matched)
    }
    return CTFontCreateWithFontDescriptor(matched, max(1, size), nil)
  }

  /// Resolves the CSS "first available font" (first face covering U+0020) for line metrics.
  func firstAvailableFont(
    familiesCSV: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    synthesis: UInt8,
    fallbackFont: CTFont,
    fontVariantNumeric: UInt8 = 0
  ) -> (font: CTFont, familyName: String)? {
    guard !familiesCSV.isEmpty else { return nil }
    let chain = resolvedChain(familiesCSV: familiesCSV, weight: weight, italic: italic)
    for item in chain {
      if let rule = item.rule {
        if rule.coversCodePoint(0x20),
           let ct = makeCTFont(
             for: rule,
             size: size,
             weight: weight,
             italic: italic,
             synthesis: synthesis,
             fontVariantNumeric: fontVariantNumeric
           ) {
          return (ct, rule.family)
        }
      } else if let pf = item.platformFamily {
        let lower = pf.lowercased()
        if let generic = Self.resolveGenericFont(
          lower: lower,
          size: size,
          weight: weight,
          italic: italic,
          fontVariantNumeric: fontVariantNumeric
        ) {
          return (generic, pf)
        }
        if lower == "sans-serif" || lower == "system-ui" || lower == "-apple-system" {
          return (fallbackFont, pf)
        }
        if let ct = Self.resolveInstalledPlatformFont(
          family: pf,
          size: size,
          fontVariantNumeric: fontVariantNumeric
        ) {
          return (ct, pf)
        }
      }
    }
    // Fallback to first loadable declared face even if its unicode-range omits space.
    for item in chain {
      if let rule = item.rule,
         let ct = makeCTFont(
           for: rule,
           size: size,
           weight: weight,
           italic: italic,
           synthesis: synthesis,
           fontVariantNumeric: fontVariantNumeric
         ) {
        return (ct, rule.family)
      }
    }
    return nil
  }

  /// Builds a `CFAttributedString` assigning per-character `CTFont` runs across `unicode-range`
  /// and family fallthrough boundaries, plus the primary CSS family name for layout dumps.
  func buildAttributedString(
    text: String,
    familiesCSV: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    synthesis: UInt8,
    fallbackFont: CTFont,
    extraAttrs: [NSAttributedString.Key: Any] = [:],
    fontVariantNumeric: UInt8 = 0
  ) -> (attributed: NSMutableAttributedString, primaryFamily: String, primaryFont: CTFont)? {
    guard !familiesCSV.isEmpty else { return nil }
    let chain = resolvedChain(familiesCSV: familiesCSV, weight: weight, italic: italic)
    guard !chain.isEmpty else { return nil }

    // Pre-resolve CTFonts for each chain entry once per string.
    var resolvedEntries: [(rule: BakeFontFaceRule?, font: CTFont, family: String)] = []
    for item in chain {
      if let rule = item.rule {
        if let ct = makeCTFont(
          for: rule,
          size: size,
          weight: weight,
          italic: italic,
          synthesis: synthesis,
          fontVariantNumeric: fontVariantNumeric
        ) {
          resolvedEntries.append((rule, ct, rule.family))
        }
      } else if let pf = item.platformFamily {
        let lower = pf.lowercased()
        if let generic = Self.resolveGenericFont(
          lower: lower,
          size: size,
          weight: weight,
          italic: italic,
          fontVariantNumeric: fontVariantNumeric
        ) {
          resolvedEntries.append((nil, generic, pf))
        } else if lower == "sans-serif" || lower == "system-ui" || lower == "-apple-system" {
          resolvedEntries.append((nil, fallbackFont, pf))
        } else if let ct = Self.resolveInstalledPlatformFont(
          family: pf,
          size: size,
          fontVariantNumeric: fontVariantNumeric
        ) {
          resolvedEntries.append((nil, ct, pf))
        }
        // A platform face accepts every remaining scalar via CoreText fallback.
        if let last = resolvedEntries.last, last.rule == nil { break }
      }
    }
    guard !resolvedEntries.isEmpty else { return nil }

    let primaryEntry = resolvedEntries.first(where: { $0.rule?.coversCodePoint(0x20) ?? true }) ?? resolvedEntries[0]
    let out = NSMutableAttributedString(string: text, attributes: extraAttrs)
    if text.isEmpty {
      return (out, primaryEntry.family, primaryEntry.font)
    }

    var utf16Offset = 0
    var runStart = 0
    var runFont: CTFont?

    func flushRun(end: Int) {
      guard let f = runFont, end > runStart else { return }
      out.addAttribute(NSAttributedString.Key(kCTFontAttributeName as String), value: f, range: NSRange(location: runStart, length: end - runStart))
    }

    for scalar in text.unicodeScalars {
      let scalarLen = scalar.utf16.count
      var chosen: CTFont = fallbackFont
      for entry in resolvedEntries {
        if let rule = entry.rule {
          if rule.coversCodePoint(scalar.value),
             let path = rule.fileURL?.path,
             hasGlyph(font: entry.font, filePath: path, scalar: scalar) {
            chosen = entry.font
            break
          }
        } else {
          chosen = entry.font
          break
        }
      }
      if let cur = runFont, cur === chosen {
        // extend current run
      } else {
        flushRun(end: utf16Offset)
        runStart = utf16Offset
        runFont = chosen
      }
      utf16Offset += scalarLen
    }
    flushRun(end: utf16Offset)

    return (out, primaryEntry.family, primaryEntry.font)
  }

  /// Measures styled text using `@font-face` per-character runs and `BakeTextMeasure` Blink rounding.
  func measureStyledText(
    familiesCSV: String,
    text: String,
    fontSize: CGFloat,
    weight: UInt16,
    italic: Bool,
    maxLines: Int,
    maxW: Float,
    scale: Double,
    defaultFamily: String?,
    fallbackFont: CTFont,
    fontVariantNumeric: UInt8 = 0
  ) -> (Float, Float)? {
    // Canvas asks for an unconstrained single line. Declining an installed
    // family here would leave the read-only query with estimated glyph widths.
    guard (maxLines == 1 && maxW.isInfinite)
      || hasCustomMatch(familiesCSV: familiesCSV, defaultFamily: defaultFamily, text: text) else { return nil }
    guard let first = firstAvailableFont(
      familiesCSV: familiesCSV,
      size: fontSize,
      weight: weight,
      italic: italic,
      synthesis: 0,
      fallbackFont: fallbackFont,
      fontVariantNumeric: fontVariantNumeric
    ) else { return nil }

    let lineH = CGFloat(BakeTextMeasure.lineHeight(first.font, scale: scale))
    let isBoundedW = maxW.isFinite && maxW >= 0
    var prepared: [CTLine] = []
    let limitW: Float? = isBoundedW ? maxW : nil

    func measureParagraph(_ p: String, lineBudget: Int) -> (w: CGFloat, lines: Int, wrapped: Bool) {
      if p.isEmpty {
        if maxLines == 0 { prepared.append(CTLineCreateWithAttributedString(NSAttributedString(string: ""))) }
        return (0, 1, false)
      }
      guard let built = buildAttributedString(
        text: p,
        familiesCSV: familiesCSV,
        size: fontSize,
        weight: weight,
        italic: italic,
        synthesis: 0,
        fallbackFont: fallbackFont,
        fontVariantNumeric: fontVariantNumeric
      ) else { return (0, 1, false) }
      let shaped = BakeTextLines.shared.paragraph(built.attributed, scale: scale)
      let advance = BakeTextMeasure.advance(shaped.line)
      let singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
      guard let limitW, Float(singleW) > limitW else {
        if maxLines == 0 { prepared.append(shaped.line) }
        return (singleW, 1, false)
      }
      if limitW <= 0.5 { return (0, 1, false) }
      if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
      let ts = shaped.typesetter
      let total = (p as NSString).length
      var start = 0
      var count = 0
      while start < total {
        let n = CTTypesetterSuggestLineBreak(ts, start, Double(limitW))
        if n <= 0 { break }
        if maxLines == 0 { prepared.append(CTTypesetterCreateLine(ts, CFRange(location: start, length: n))) }
        count += 1
        if lineBudget > 0 && count >= lineBudget { break }
        start += n
      }
      count = max(1, count)
      return (count > 1 ? CGFloat(limitW) : min(singleW, CGFloat(limitW)), count, count > 1)
    }

    var measuredW: CGFloat = 0
    var lineCount = 0
    if text.isEmpty {
      lineCount = 1
    } else if !text.utf8.contains(0x0A) && !text.utf8.contains(0x0D) {
      let r = measureParagraph(text, lineBudget: maxLines)
      measuredW = r.w
      lineCount = r.lines
    } else {
      let paragraphs = text.replacingOccurrences(of: "\r\n", with: "\n")
        .split(separator: "\n", omittingEmptySubsequences: false)
        .flatMap { $0.split(separator: "\r", omittingEmptySubsequences: false) }
      var wrapped = false
      for p in paragraphs {
        let budget = maxLines > 0 ? maxLines - lineCount : 0
        if maxLines > 0 && budget <= 0 { break }
        let r = measureParagraph(String(p), lineBudget: budget)
        measuredW = max(measuredW, r.w)
        lineCount += r.lines
        wrapped = wrapped || r.wrapped
      }
      if wrapped, let limitW { measuredW = CGFloat(limitW) }
    }
    if maxLines == 0 && prepared.count == lineCount {
      BakePreparedText.shared.record(
        .init(text, first.font, scale, fontVariantNumeric), limit: maxW, width: Float(measuredW), lines: prepared
      )
    }
    return (Float(measuredW), Float(lineH * CGFloat(max(1, lineCount))))
  }
}
