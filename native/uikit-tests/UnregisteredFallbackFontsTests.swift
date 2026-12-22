#if canImport(UIKit)
import CoreText
import UIKit
import XCTest

/// Throwaway probe for #564, not for main: does a fallback list work when its fonts come from file data
/// and nothing is registered? It uses no BakeNative code.
@MainActor
final class UnregisteredFallbackFontsTests: XCTestCase {
  private static let fonts = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/e2e/parity5/fonts")
  private let size: CGFloat = 40
  private let hebrewText = "\u{05E9}\u{05DC}\u{05D5}\u{05DD}"
  private let arabicText = "\u{0633}\u{0644}\u{0627}\u{0645}"
  private var registered: [CGFont] = []

  override func tearDown() async throws {
    for font in registered { CTFontManagerUnregisterGraphicsFont(font, nil) }
    registered = []
  }

  /// Sans has no Hebrew letters, so all of them come from the fallback list.
  func testUnregisteredFallbackLooksLikeTheRegisteredOne() throws {
    let sansData = try data("Sans"), hebrewData = try data("Hebrew")
    let sans = try descriptor(sansData), hebrew = try descriptor(hebrewData)
    let hebrewDirect = CTFontCreateWithFontDescriptor(hebrew, size, nil)
    let sansDirect = CTFontCreateWithFontDescriptor(sans, size, nil)
    for font in [sansDirect, hebrewDirect] {
      let name = CTFontCopyPostScriptName(font) as String
      XCTAssertNil(UIFont(name: name, size: size), "SETUP: \(name) is registered already")
    }

    let font = withFallback(sans, hebrew)
    let line = coreTextLine(hebrewText, font)
    XCTAssertEqual(runFonts(line), [CTFontCopyPostScriptName(hebrewDirect) as String], "A: the font of the runs")
    XCTAssertEqual(width(line), width(coreTextLine(hebrewText, hebrewDirect)), accuracy: 0.01, "A: the width")
    let mixed = "Ab \(hebrewText)"
    let unregistered = try looks(mixed, font)
    let system = try looks(mixed, sansDirect)

    // The way of main: registered, and named by family.
    try register(sansData)
    try register(hebrewData)
    let base = try XCTUnwrap(UIFont(name: CTFontCopyPostScriptName(sansDirect) as String, size: size))
    let family = CTFontCopyFamilyName(hebrewDirect) as String
    let today = UIFont(
      descriptor: base.fontDescriptor.addingAttributes([.cascadeList: [UIFontDescriptor(fontAttributes: [.family: family])]]),
      size: size
    )
    for (new, old, none) in zip3(unregistered, try looks(mixed, today as CTFont), system) {
      XCTAssertNotEqual(old.pixels, none.pixels, "SETUP: \(new.name): the system's Hebrew looks the same")
      XCTAssertEqual(new.size, old.size, "B: \(new.name): the size")
      XCTAssertTrue(new.pixels == old.pixels, "B: \(new.name): the pixels. As without the list: \(new.pixels == none.pixels)")
    }
  }

  /// Two files with equal internal names, one of them registered by someone else.
  func testFilesWithEqualInternalNamesAreNotMixedUp() throws {
    let original = try data("Arabic")
    let wide = try doubledWidths(original)
    let sans = try descriptor(try data("Sans"))
    try register(original)
    let first = try descriptor(original), second = try descriptor(wide)
    let firstDirect = CTFontCreateWithFontDescriptor(first, size, nil)
    let secondDirect = CTFontCreateWithFontDescriptor(second, size, nil)
    XCTAssertEqual(CTFontCopyPostScriptName(firstDirect) as String, CTFontCopyPostScriptName(secondDirect) as String, "SETUP")

    let narrow = width(coreTextLine(arabicText, firstDirect))
    XCTAssertGreaterThan(narrow, 1, "SETUP")
    XCTAssertEqual(width(coreTextLine(arabicText, secondDirect)), narrow * 2, accuracy: 0.5, "C: used directly")
    XCTAssertEqual(width(coreTextLine(arabicText, withFallback(sans, first))), narrow, accuracy: 0.5, "D: first file as fallback")
    XCTAssertEqual(width(coreTextLine(arabicText, withFallback(sans, second))), narrow * 2, accuracy: 0.5, "D: second file as fallback")
    XCTAssertEqual(width(coreTextLine(arabicText, withFallback(sans, first))), narrow, accuracy: 0.5, "D: first file again")
    XCTAssertFalse(CFEqual(firstDirect, secondDirect), "E: CoreText calls the two fonts equal, so no cache may be shared")
  }

  private struct Look {
    let name: String
    let size: CGSize
    let pixels: Data
  }

  /// One text measured and drawn as CoreText, a label and TextKit (text fields and text areas) do it.
  private func looks(_ text: String, _ font: CTFont) throws -> [Look] {
    let value = NSAttributedString(string: text, attributes: [.font: font as UIFont, .foregroundColor: UIColor.black])
    let box = CGRect(x: 0, y: 0, width: 400, height: 120)
    let line = coreTextLine(text, font)
    let coreText = image(box) { context in
      context.translateBy(x: 0, y: box.height)
      context.scaleBy(x: 1, y: -1)
      context.textPosition = CGPoint(x: 10, y: 40)
      CTLineDraw(line, context)
    }
    let label = UILabel(frame: box)
    label.attributedText = value
    let labelPixels = image(box) { _ in label.drawText(in: box) }

    let storage = NSTextStorage(attributedString: value)
    let layout = NSLayoutManager()
    let container = NSTextContainer(size: box.size)
    layout.addTextContainer(container)
    storage.addLayoutManager(layout)
    let glyphs = layout.glyphRange(for: container)
    let textKit = image(box) { _ in layout.drawGlyphs(forGlyphRange: glyphs, at: .zero) }

    let empty = image(box) { _ in }
    let all = [
      Look(name: "CoreText", size: CGSize(width: width(line), height: 0), pixels: coreText),
      Look(name: "UILabel", size: label.intrinsicContentSize, pixels: labelPixels),
      Look(name: "TextKit", size: layout.usedRect(for: container).size, pixels: textKit),
    ]
    for look in all { XCTAssertNotEqual(look.pixels, empty, "SETUP: \(look.name) drew nothing") }
    return all
  }

  private func image(_ box: CGRect, _ draw: (CGContext) -> Void) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    return UIGraphicsImageRenderer(size: box.size, format: format).pngData { draw($0.cgContext) }
  }

  private func zip3<T>(_ a: [T], _ b: [T], _ c: [T]) -> [(T, T, T)] {
    a.indices.map { (a[$0], b[$0], c[$0]) }
  }

  private func withFallback(_ base: CTFontDescriptor, _ fallback: CTFontDescriptor) -> CTFont {
    let list = [kCTFontCascadeListAttribute: [fallback]] as CFDictionary
    return CTFontCreateWithFontDescriptor(CTFontDescriptorCreateCopyWithAttributes(base, list), size, nil)
  }

  private func coreTextLine(_ text: String, _ font: CTFont) -> CTLine {
    CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font as UIFont]))
  }

  private func width(_ line: CTLine) -> Double { CTLineGetTypographicBounds(line, nil, nil, nil) }

  private func runFonts(_ line: CTLine) -> Set<String> {
    Set((CTLineGetGlyphRuns(line) as? [CTRun] ?? []).compactMap { run in
      let attributes = CTRunGetAttributes(run) as NSDictionary
      return (attributes[kCTFontAttributeName as String] as? UIFont)?.fontName
    })
  }

  private func data(_ script: String) throws -> Data {
    try Data(contentsOf: Self.fonts.appendingPathComponent("BakeParity\(script)-Regular.ttf"))
  }

  private func descriptor(_ data: Data) throws -> CTFontDescriptor {
    let all = CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor]
    return try XCTUnwrap(all?.first, "SETUP: CoreText does not read the file")
  }

  private func register(_ data: Data) throws {
    let font = try XCTUnwrap(CGDataProvider(data: data as CFData).flatMap { CGFont($0) }, "SETUP")
    var error: Unmanaged<CFError>?
    XCTAssertTrue(
      CTFontManagerRegisterGraphicsFont(font, &error),
      "SETUP: not registered: \(String(describing: error?.takeRetainedValue()))"
    )
    registered.append(font)
  }

  /// The same font file with every advance width doubled. Its names stay as they are.
  private func doubledWidths(_ font: Data) throws -> Data {
    var bytes = [UInt8](font)
    func u16(_ at: Int) -> Int { Int(bytes[at]) << 8 | Int(bytes[at + 1]) }
    func u32(_ at: Int) -> Int { u16(at) << 16 | u16(at + 2) }
    var tables: [String: Int] = [:]
    for i in 0..<u16(4) {
      let entry = 12 + i * 16
      tables[String(decoding: bytes[entry..<entry + 4], as: UTF8.self)] = u32(entry + 8)
    }
    let hhea = try XCTUnwrap(tables["hhea"]), hmtx = try XCTUnwrap(tables["hmtx"])
    for i in 0..<u16(hhea + 34) {
      let doubled = UInt16(clamping: u16(hmtx + i * 4) * 2)
      bytes[hmtx + i * 4] = UInt8(doubled >> 8)
      bytes[hmtx + i * 4 + 1] = UInt8(doubled & 0xFF)
    }
    return Data(bytes)
  }
}
#endif
