#if canImport(UIKit)
@testable import BakeNativeKit
import SwiftUI
import UIKit
import XCTest

/// SwiftUI text in a root gets the weight and style of a bundle font wherever the modifiers stand (#564).
/// It uses nothing that is new in the pull request, so it also runs on the base.
@MainActor
final class RootFontsSwiftUITests: XCTestCase {
  private let font = #"{"$type":"font","family":"Geist","size":40}"#
  private let boldFont = #"{"$type":"font","family":"Geist","size":40,"weight":"bold"}"#
  private let bold = #"{"$type":"bold"}"#
  private let italic = #"{"$type":"italic"}"#

  func testBoldOfAVariableFont() throws { try assertBold(["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]) }

  func testBoldOfTwoFiles() throws {
    try assertBold([
      "regular.ttf": try FontFileFixtures.geist("Geist-Regular"), "bold.ttf": try FontFileFixtures.geist("Geist-Bold"),
    ])
  }

  func testItalicOfASecondFile() throws {
    let upright = try FontFileFixtures.core("Geist-Variable"), slanted = try FontFileFixtures.core("Geist-Italic-Variable")
    let files = ["Geist.ttf": upright, "GeistItalic.ttf": slanted]
    // With the italic file alone, plain text is drawn with it.
    let expected = try pixels(["GeistItalic.ttf": slanted], text: [font])
    XCTAssertNotEqual(try pixels(files, text: [font]), expected, "SETUP: upright and italic look the same")
    XCTAssertTrue(try pixels(files, text: [font, italic]) == expected, "after the font")
    XCTAssertTrue(try pixels(files, text: [italic, font]) == expected, "before the font")
    XCTAssertTrue(try pixels(files, text: [font], around: [italic]) == expected, "around the text")
    XCTAssertTrue(try pixels(files, text: [italic], around: [font]) == expected, "the font around the text")
  }

  /// A system font inside a bundle font keeps what the modifiers around both ask for.
  func testASystemFontInsideABundleFontStaysBold() throws {
    let files = ["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]
    let system = #"{"$type":"font","size":40}"#
    let expected = try pixels(files, text: [system], around: [bold])
    XCTAssertNotEqual(try pixels(files, text: [system]), expected, "SETUP: regular and bold look the same")
    XCTAssertTrue(try pixels(files, text: [system], around: [font, bold]) == expected)
    // SwiftUI can draw `.fontWeight(.bold)` differently from `.bold()`, so each keeps its own.
    let weight = #"{"$type":"font","weight":"bold"}"#
    XCTAssertTrue(
      try pixels(files, text: [system], around: [font, weight]) == pixels(files, text: [system], around: [weight]),
      "a weight"
    )
  }

  /// The number counts, wherever `.bold()` stands. Two of these pairs have `.bold()` inside it.
  func testBoldAndAWeightAroundAndInsideASystemFont() throws {
    let files = ["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]
    let system = #"{"$type":"font","size":40}"#
    let light = #"{"$type":"font","weight":"light"}"#
    let weight = #"{"$type":"font","weight":"bold"}"#
    XCTAssertNotEqual(
      try pixels(files, text: [light, system]), try pixels(files, text: [bold, system]), "SETUP: light and bold look the same"
    )
    for (outer, inner) in [(light, bold), (bold, light), (weight, bold), (bold, weight), (bold, italic), (weight, italic)] {
      XCTAssertTrue(
        try pixels(files, text: [inner, system], around: [font, outer]) == pixels(files, text: [inner, system], around: [outer]),
        "\(inner) inside \(outer)"
      )
    }
  }

  /// `font({ size, weight })` has its weight in the font itself, not in a modifier around it.
  func testBoldAndAWeightAroundASystemFontWithAWeight() throws {
    let files = ["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]
    let system = #"{"$type":"font","size":40,"weight":"light"}"#
    for outer in [bold, weight("bold"), weight("medium")] {
      let expected = try pixels(files, text: [system], around: [outer])
      XCTAssertTrue(try pixels(files, text: [system], around: [font, outer]) == expected, outer)
    }
  }

  /// Every weight with `.bold()` around and inside it, as plain SwiftUI draws the font.
  func testWeightAndBoldOfASystemFontAreThoseOfSwiftUI() throws {
    try assertAsSwiftUI(#"{"$type":"font","size":40}"#, .system(size: 40))
  }

  func testWeightAndBoldOfAnInstalledFontAreThoseOfSwiftUI() throws {
    try assertAsSwiftUI(#"{"$type":"font","family":"Helvetica Neue","size":40}"#, .custom("Helvetica Neue", size: 40))
  }

  /// SwiftUI draws the four registered Geist files with the same faces.
  func testWeightAndBoldOfABundleFont() throws {
    let files = [
      "regular.ttf": try FontFileFixtures.geist("Geist-Regular"), "medium.ttf": try FontFileFixtures.geist("Geist-Medium"),
      "semibold.ttf": try FontFileFixtures.geist("Geist-SemiBold"), "bold.ttf": try FontFileFixtures.geist("Geist-Bold"),
    ]
    for (name, number, boldInside) in [
      ("light", "regular", "bold"), ("medium", "medium", "bold"), ("semibold", "semibold", "semibold"),
      ("bold", "bold", "bold"), ("heavy", "bold", "bold"), ("black", "bold", "bold"),
    ] {
      let onFont = ##"{"$type":"font","family":"Geist","size":40,"weight":"\##(name)"}"##
      let around = try pixels(files, text: [geist(number)]), inside = try pixels(files, text: [geist(boldInside)])
      XCTAssertTrue(try pixels(files, text: [font, weight(name)]) == around, "\(name) alone")
      XCTAssertTrue(try pixels(files, text: [font, weight(name), bold]) == around, "bold around \(name)")
      XCTAssertTrue(try pixels(files, text: [onFont, bold]) == around, "bold around a font with \(name)")
      XCTAssertTrue(try pixels(files, text: [bold, weight(name), font]) == inside, "bold inside \(name)")
      XCTAssertTrue(try pixels(files, text: [bold, onFont]) == inside, "bold inside a font with \(name)")
    }
  }

  /// SwiftUI makes a variable `CTFont` again for `.bold()` and loses its size. The bundle's font keeps it.
  func testAVariableFontKeepsItsSize() throws {
    let files = ["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]
    let height = try image(files, text: [font]).size.height
    for text in [[font, bold], [bold, font], [font, weight("light"), bold], [bold, weight("light"), font]] {
      XCTAssertEqual(try image(files, text: text).size.height, height, accuracy: 1, "\(text)")
    }
  }

  private func weight(_ name: String) -> String { ##"{"$type":"font","weight":"\##(name)"}"## }

  private func geist(_ weight: String) -> String { ##"{"$type":"font","family":"Geist","size":40,"weight":"\##(weight)"}"## }

  private func assertAsSwiftUI(_ json: String, _ font: Font, line: UInt = #line) throws {
    let files = ["Geist.ttf": try FontFileFixtures.core("Geist-Variable")]
    // The type is erased, so these are the modifiers of a view and not those of `Text`.
    let text = AnyView(Text("WiWiWi").font(font)), boldText = AnyView(text.bold())
    func check(_ modifiers: [String], _ view: some View, _ name: String) throws {
      let expected = try width(view)
      XCTAssertEqual(try image(files, text: [json] + modifiers).size.width, expected, accuracy: 0.01, name, line: line)
      XCTAssertEqual(
        try image(files, text: [json], around: [self.font] + modifiers).size.width, expected, accuracy: 0.01,
        "\(name), inside a bundle font", line: line
      )
    }
    XCTAssertNotEqual(try width(text), try width(boldText), "SETUP: regular and bold are equally wide", line: line)
    try check([], text, "plain")
    try check([bold], boldText, "bold")
    let weights: [(String, Font.Weight)] = [
      ("light", .light), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy), ("black", .black),
    ]
    for (name, value) in weights {
      try check([weight(name)], text.fontWeight(value), name)
      try check([bold, weight(name)], AnyView(boldText.fontWeight(value)), "bold inside \(name)")
      try check([weight(name), bold], AnyView(AnyView(text.fontWeight(value)).bold()), "bold around \(name)")
    }
  }

  private func width(_ view: some View) throws -> CGFloat {
    let renderer = ImageRenderer(content: view.fixedSize())
    renderer.scale = 2
    return try XCTUnwrap(renderer.uiImage, "SwiftUI drew nothing").size.width
  }

  private func assertBold(_ files: [String: Data], line: UInt = #line) throws {
    let regular = try pixels(files, text: [font])
    let expected = try pixels(files, text: [boldFont])
    XCTAssertNotEqual(regular, expected, "weight: bold is drawn as regular", line: line)
    XCTAssertTrue(try pixels(files, text: [font, bold]) == expected, "after the font", line: line)
    XCTAssertTrue(try pixels(files, text: [bold, font]) == expected, "before the font", line: line)
    XCTAssertTrue(try pixels(files, text: [font], around: [bold]) == expected, "around the text", line: line)
    XCTAssertTrue(try pixels(files, text: [bold], around: [font]) == expected, "the font around the text", line: line)
  }

  /// A SwiftUI text in a root whose bundle has `files` in its `fonts/` folder, inside a stack with modifiers.
  private func pixels(_ files: [String: Data], text: [String], around: [String] = []) throws -> Data {
    try XCTUnwrap(try image(files, text: text, around: around).pngData())
  }

  private func image(_ files: [String: Data], text: [String], around: [String] = []) throws -> UIImage {
    let manager = FileManager.default
    let dir = manager.temporaryDirectory.appendingPathComponent("bn-swiftui-fonts-\(UUID().uuidString)")
    try manager.createDirectory(at: dir.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    defer { try? manager.removeItem(at: dir) }
    for (name, data) in files { try data.write(to: dir.appendingPathComponent("fonts/\(name)")) }
    let js = """
      const host = __bn.createCustom(5);
      __bn.customPayload(host, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [{
        id: 2, kind: "vstack", props: { modifiers: [\(around.joined(separator: ","))] }, text: "", children: [
          { id: 3, kind: "text", props: { modifiers: [\(text.joined(separator: ","))] }, text: "WiWiWi", children: [] }
        ]
      }] }));
      __bn.insert(__bn.root(), host, null);
      __bn.commit();
    """
    try Data(js.utf8).write(to: dir.appendingPathComponent("app.js"))
    try Data("{}".utf8).write(to: dir.appendingPathComponent("manifest.json"))
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    defer { root.destroy() }
    let host = try XCTUnwrap(find(BakeSwiftUIHostView.self, in: root), "The bundle showed no SwiftUI host")
    let renderer = ImageRenderer(content: SUIHostContent(model: host.model).fixedSize())
    renderer.scale = 2
    return try XCTUnwrap(renderer.uiImage, "SwiftUI drew nothing")
  }

  private func find<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
    for sub in view.subviews {
      if let match = sub as? T ?? find(type, in: sub) { return match }
    }
    return nil
  }
}
#endif
