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

  /// The innermost modifier counts, as it does without the bundle font.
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
    return try XCTUnwrap(renderer.uiImage?.pngData(), "SwiftUI drew nothing")
  }

  private func find<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
    for sub in view.subviews {
      if let match = sub as? T ?? find(type, in: sub) { return match }
    }
    return nil
  }
}
#endif
