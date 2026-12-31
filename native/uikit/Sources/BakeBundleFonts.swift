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
  /// The fonts of a root without a bundle: the installed ones.
  static let withoutBundle = BakeBundleFonts(rules: [])

  let files: BakeBundleFontFiles
  let lines = BakeTextLines()
  #if canImport(UIKit)
  let defaults: BakeDefaultFonts
  #endif
  let rules: [BakeFontFaceRule]
  private let rulesByFamily: [String: [BakeFontFaceRule]]
  private var chosen: [String: [Int: [BakeFontFaceRule]]] = [:]
  /// How often the core was asked.
  private(set) var questions = 0
  private var ctFontCache: [String: CTFont] = [:]
  private var glyphCoverageCache: [String: Bool] = [:]
  private var lastFamilies: (csv: String, names: [String])?

  init(rules: [BakeFontFaceRule], files: BakeBundleFontFiles = BakeBundleFontFiles()) {
    self.rules = rules
    self.files = files
    #if canImport(UIKit)
    defaults = BakeDefaultFonts(files: files)
    #endif
    rulesByFamily = Dictionary(grouping: rules, by: \.familyLower)
  }

  /// The faces of a declared family that draw a style, or nil for any other family.
  private func faces(_ familyLower: String, weight: UInt16, italic: Bool) -> [BakeFontFaceRule]? {
    guard let candidates = faces(familyLower) else { return nil }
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

  private static func isSystemFamily(_ lower: String) -> Bool {
    lower == "system-ui" || lower == "sans-serif" || lower == "-apple-system"
  }

  static func isKeyword(_ lower: String) -> Bool {
    isExplicitGenericFamily(lower) || isSystemFamily(lower)
  }

  /// CSS synthetic oblique shear (~14 deg, matching Blink/Skia skewX(-0.25)).
  static let oblique = CGAffineTransform(a: 1, b: 0, c: 0.249328, d: 1, tx: 0, ty: 0)

  /// The faces of a family in this bundle: its CSS rules, or the files that have the name inside.
  private func faces(_ lower: String) -> [BakeFontFaceRule]? {
    if let rules = rulesByFamily[lower] { return rules }
    // These names never mean a file, so the files are not read for them.
    if Self.isKeyword(lower) { return nil }
    return files.rules(family: lower)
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
  /// or to another installed or generic family (`monospace`, `serif`). A family after the default one or the system's
  /// counts only for text that is not ASCII, such as the Hebrew in `["Bake Parity Sans", "Bake Parity Hebrew"]`. After
  /// the system's only a font of the app counts: `-apple-system, "Helvetica Neue"` is a usual list. The system's font
  /// counts itself when the app has another default font, which draws a text without a match.
  func hasCustomMatch(familiesCSV: String, defaultFamily: String?, text: String? = nil) -> Bool {
    guard !familiesCSV.isEmpty else { return false }
    let families = families(familiesCSV)
    let defLower = defaultFamily.flatMap { $0.isEmpty ? nil : $0.lowercased() }
    var sawDefault = false
    var sawSystem = false
    var hasMoreThanASCII: Bool?
    // Behind such a font a family draws only what that one lacks.
    func isAsked() -> Bool {
      guard sawDefault || sawSystem else { return true }
      if let hasMoreThanASCII { return hasMoreThanASCII }
      let known = text?.unicodeScalars.contains(where: { $0.value > 0x7F }) != false
      hasMoreThanASCII = known
      return known
    }
    for fam in families {
      let lower = fam.lowercased()
      if let rules = faces(lower), !rules.isEmpty {
        if let defLower, lower == defLower {
          sawDefault = true
          continue
        }
        if isAsked() { return true }
      } else if Self.isExplicitGenericFamily(lower) {
        if !sawSystem && isAsked() { return true }
      } else if let defLower, lower == defLower {
        sawDefault = true
      } else if Self.isSystemFamily(lower) {
        if defLower != nil && !sawDefault { return true }
        sawSystem = true
      } else if isAsked(), sawSystem ? BakeInstalledFonts.shared.isOfTheApp(fam) : BakeInstalledFonts.shared.has(fam) {
        return true
      }
    }
    return false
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
    guard let url = rule.fileURL, let baseDesc = files.descriptor(for: url) else { return nil }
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
      var matrix = Self.oblique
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

  /// The family of the app's default font. A macOS build of this package is only for its unit tests and has none.
  private static var defaultFamily: String? {
    #if canImport(UIKit)
    return BakeFontRegistry.defaultFamily.flatMap { $0.isEmpty ? nil : $0 }
    #else
    return nil
    #endif
  }

  /// True for a character that is drawn in the font of the one before it: a mark, a joiner, a line end.
  private static func staysWithPrevious(_ scalar: Unicode.Scalar, _ previous: Unicode.Scalar) -> Bool {
    if scalar.isASCII && scalar.value >= 0x20 { return false }
    if previous.value == 0x200D || (0x1F3FB...0x1F3FF).contains(scalar.value) { return true }
    switch scalar.properties.generalCategory {
    case .nonspacingMark, .enclosingMark, .spacingMark, .format, .control, .lineSeparator, .paragraphSeparator: return true
    default: return false
    }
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

  /// The font for a family that the app does not declare: a generic one, the app's default font (`fallbackFont`, which
  /// is the system's when the app sets none), the system's, or an installed one. Nil when there is none: the next family
  /// of the list is asked.
  private static func platformFont(
    _ family: String,
    size: CGFloat,
    weight: UInt16,
    italic: Bool,
    fallbackFont: CTFont,
    fontVariantNumeric: UInt8
  ) -> CTFont? {
    let lower = family.lowercased()
    if let generic = resolveGenericFont(
      lower: lower, size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric
    ) {
      return generic
    }
    let defaultLower = defaultFamily?.lowercased()
    if lower == defaultLower { return fallbackFont }
    if isSystemFamily(lower) {
      #if canImport(UIKit)
      if defaultLower != nil {
        return BakeInstalledFonts.shared.systemFont(size: size, weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric)
      }
      #endif
      return fallbackFont
    }
    guard let font = BakeInstalledFonts.shared.font(family, size: size, weight: weight, italic: italic) else { return nil }
    return fontVariantNumeric == 0 ? font : BakeTextTypography.applyingFontVariantNumeric(fontVariantNumeric, to: font)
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
        if let ct = Self.platformFont(
          pf, size: size, weight: weight, italic: italic, fallbackFont: fallbackFont, fontVariantNumeric: fontVariantNumeric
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

  /// The fonts of the list in order. The fonts that a character is looked for in later are not in it.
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
        if let ct = Self.platformFont(
          pf, size: size, weight: weight, italic: italic, fallbackFont: fallbackFont, fontVariantNumeric: fontVariantNumeric
        ) {
          resolvedEntries.append((nil, ct, pf))
        }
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
    let others = (fonts.map { $0.font } + [fallbackFont]).map(CTFontCopyFontDescriptor)
    let descriptor = CTFontDescriptorCreateCopyWithAttributes(
      CTFontCopyFontDescriptor(first), [kCTFontCascadeListAttribute: others] as CFDictionary
    )
    return CTFontCreateWithFontDescriptor(descriptor, CTFontGetSize(first), nil)
  }

  /// Lookup for native views, including names inside a file that CSS does not use.
  func bundleFont(named name: String, size: CGFloat, weight: Int?, italic: Bool) -> CTFont? {
    let lower = name.lowercased()
    let rule: BakeFontFaceRule?
    if let faces = faces(lower) {
      let matches = matchCssFontFaces(candidates: faces, targetWeight: weight ?? 400, italic: italic)
      rule = matches.first { $0.coversCodePoint(0x20) } ?? matches.first
    } else if Self.isKeyword(lower) {
      rule = nil
    } else {
      rule = files.face(named: name, weight: weight, italic: italic)?.rule
    }
    return rule.flatMap {
      makeCTFont(for: $0, size: size, weight: UInt16(clamping: weight ?? 400), italic: italic, synthesis: bakeFontSynthesisAll)
    }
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

    // What no font of the list has: the app's default font comes next, then the system's fonts.
    let rest = Self.defaultFamily == nil ? (resolvedEntries.first(where: { $0.rule == nil })?.font ?? fallbackFont) : fallbackFont
    var utf16Offset = 0
    var runStart = 0
    var runFont: CTFont?
    var previous: Unicode.Scalar = " "

    func flushRun(end: Int) {
      guard let f = runFont, end > runStart else { return }
      out.addAttribute(NSAttributedString.Key(kCTFontAttributeName as String), value: f, range: NSRange(location: runStart, length: end - runStart))
    }

    for scalar in text.unicodeScalars {
      let scalarLen = scalar.utf16.count
      var chosen = rest
      if let runFont, Self.staysWithPrevious(scalar, previous) {
        chosen = runFont
      } else {
        for entry in resolvedEntries where has(entry, scalar) {
          chosen = entry.font
          break
        }
      }
      previous = scalar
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

  /// Every font of the platform is taken to have ASCII, and most texts ask for nothing else.
  private func has(_ entry: (rule: BakeFontFaceRule?, font: CTFont, family: String), _ scalar: Unicode.Scalar) -> Bool {
    guard let rule = entry.rule else {
      return scalar.isASCII
        || hasGlyph(font: entry.font, filePath: CTFontCopyPostScriptName(entry.font) as String, scalar: scalar)
    }
    guard rule.coversCodePoint(scalar.value), let path = rule.fileURL?.path else { return false }
    return hasGlyph(font: entry.font, filePath: path, scalar: scalar)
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
      let shaped = self.lines.paragraph(built.attributed, scale: scale)
      let advance = BakeTextMeasure.advance(shaped.line)
      let singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
      guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
      if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
      let ts = shaped.typesetter
      let total = (p as NSString).length
      var start = 0
      var count = 0
      while start < total {
        let n = BakeTextLayoutLogic.lineLength(ts, of: p as NSString, from: start, width: Double(limitW))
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
