import CoreGraphics
import CoreText
import Foundation
#if canImport(UIKit)
import UIKit
#endif

let bakeFontSynthesisWeight: UInt8 = 1
let bakeFontSynthesisStyle: UInt8 = 2
let bakeFontSynthesisAll: UInt8 = bakeFontSynthesisWeight | bakeFontSynthesisStyle

/// The fonts of one bundle: its `@font-face` rules and what CoreText made of their files
/// (`CTFontManagerCreateFontDescriptorsFromData`, supporting `.ttf`, `.otf`, `.woff`, `.woff2`
/// and variable `wght` axes via `kCTFontVariationAttribute`).
@MainActor
final class BakeBundleFonts {
  /// The fonts of the bundle that loaded last. All roots still measure and draw with them (#564).
  private(set) static var current = BakeBundleFonts(rules: [])

  static func use(_ fonts: BakeBundleFonts) {
    guard fonts !== current else { return }
    current = fonts
    BakeTextLines.shared.clear()
  }

  let rules: [BakeFontFaceRule]
  private let rulesByFamily: [String: [BakeFontFaceRule]]
  private var chosen: [String: [Int: [BakeFontFaceRule]]] = [:]
  /// How often the core was asked.
  private(set) var questions = 0
  private var descriptorCache: [String: CTFontDescriptor] = [:]
  private var missingDescriptors: Set<String> = []
  /// A font file was there when the bundle was opened, but reading it failed.
  private(set) var hasUnreadFile = false
  private var ctFontCache: [String: CTFont] = [:]
  private var glyphCoverageCache: [String: Bool] = [:]
  private var lastFamilies: (csv: String, names: [String])?

  init(rules: [BakeFontFaceRule]) {
    self.rules = rules
    rulesByFamily = Dictionary(grouping: rules, by: \.familyLower)
  }

  /// The faces of a declared family that draw a style, or nil for any other family.
  private func faces(_ familyLower: String, weight: UInt16, italic: Bool) -> [BakeFontFaceRule]? {
    guard let candidates = rulesByFamily[familyLower] else { return nil }
    let style = Int(weight) * 2 + (italic ? 1 : 0)
    if let known = chosen[familyLower]?[style] { return known }
    questions += 1
    let faces = matchCssFontFaces(candidates: candidates, targetWeight: Int(weight), italic: italic)
    chosen[familyLower, default: [:]][style] = faces
    return faces
  }

  // Layout probes the same inherited stack at multiple widths and font sizes.
  private func families(_ csv: String) -> [String] {
    if let lastFamilies, lastFamilies.csv == csv { return lastFamilies.names }
    let names = parseCssFamilyList(csv)
    lastFamilies = (csv, names)
    return names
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
    let contents = try? Data(contentsOf: url)
    if contents == nil { hasUnreadFile = true }
    guard let data = contents,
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
      if let faces = faces(fam.lowercased(), weight: weight, italic: italic) {
        for r in faces { chain.append((r, nil)) }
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

  /// The fonts of the list in order, up to the first one of the platform, which draws every other character.
  private func listedFonts(
    familiesCSV: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    synthesis: UInt8,
    fallbackFont: CTFont,
    fontVariantNumeric: UInt8
  ) -> [(rule: BakeFontFaceRule?, font: CTFont, family: String)] {
    let chain = resolvedChain(familiesCSV: familiesCSV, weight: weight, italic: italic)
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
    return resolvedEntries
  }

  /// One font for a view that takes no more than one: the first available font of the list. CoreText asks the others in
  /// their order for a character it does not have, and `fallbackFont` last.
  func fieldFont(
    familiesCSV: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    synthesis: UInt8,
    defaultFamily: String?,
    fallbackFont: CTFont,
    fontVariantNumeric: UInt8 = 0
  ) -> CTFont {
    guard hasCustomMatch(familiesCSV: familiesCSV, defaultFamily: defaultFamily) else { return fallbackFont }
    var fonts = listedFonts(
      familiesCSV: familiesCSV, size: size, weight: weight, italic: italic, synthesis: synthesis,
      fallbackFont: fallbackFont, fontVariantNumeric: fontVariantNumeric
    )
    guard !fonts.isEmpty else { return fallbackFont }
    let first = fonts.remove(at: fonts.firstIndex { $0.rule?.coversCodePoint(0x20) ?? true } ?? 0).font
    // The descriptor of a font keeps its slant and its features.
    var others = (fonts.map { $0.font } + [fallbackFont]).map(CTFontCopyFontDescriptor)
    if let more = CTFontCopyAttribute(fallbackFont, kCTFontCascadeListAttribute) as? [CTFontDescriptor] { others += more }
    let descriptor = CTFontDescriptorCreateCopyWithAttributes(
      CTFontCopyFontDescriptor(first), [kCTFontCascadeListAttribute: others] as CFDictionary
    )
    return CTFontCreateWithFontDescriptor(descriptor, CTFontGetSize(first), nil)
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
    let resolvedEntries = listedFonts(
      familiesCSV: familiesCSV, size: size, weight: weight, italic: italic, synthesis: synthesis,
      fallbackFont: fallbackFont, fontVariantNumeric: fontVariantNumeric
    )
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
    let limitW: Float? = isBoundedW ? maxW : nil

    func measureParagraph(_ p: String, lineBudget: Int) -> (w: CGFloat, lines: Int, wrapped: Bool) {
      if p.isEmpty { return (0, 1, false) }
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
      guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
      if limitW <= 0.5 { return (0, 1, false) }
      if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
      let ts = shaped.typesetter
      let total = (p as NSString).length
      var start = 0
      var count = 0
      while start < total {
        let n = CTTypesetterSuggestLineBreak(ts, start, Double(limitW))
        if n <= 0 { break }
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
    return (Float(measuredW), Float(lineH * CGFloat(max(1, lineCount))))
  }
}
