#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A word of joined letters with a color inside, wider than its line, with `overflow-wrap: anywhere` or `break-word`.
/// The core gives such a text no pieces, so `UILabel` breaks its lines. It has to cut the word where the core cuts it,
/// or the lines do not fit the box (`joined_cut_tests.rs`).
///
/// `ink` is how many device columns the ink of each line spans in Chromium 159.0.8154.6 with the same font at scale 3,
/// the same with and without the color (`docs/design/cut-words/joined.cjs`). The lines have 4, 3, 4, 3 letters in a box
/// of 100 px and 4, 4, 5, 1 in one of 120 px. One letter more or less on a line moves its ink by at least 38 columns.
@MainActor
final class JoinedWordCutTests: XCTestCase {
  private static let parts = [
    "\u{645}\u{62D}\u{645}\u{62D}", "\u{62C}\u{62D}\u{645}\u{633}\u{62D}", "\u{645}\u{628}\u{62D}\u{645}\u{62D}",
  ]
  private static let scale = 3
  private static let line = 120

  func testAJoinedWordWithAColorIsCutAsInChromium() throws {
    BakeBundleFonts.use(try fonts())
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }
    for (width, ink) in [(100, [278, 228, 295, 229]), (120, [278, 330, 339, 83])] {
      for wrap in ["anywhere", "break-word"] {
        let name = "\(wrap), \(width) px"
        let found = try drawn(width: width, wrap: wrap)
        print("JoinedWordCut, \(name): box \(found.height) pt high, ink \(found.ink)")
        XCTAssertEqual(found.height, CGFloat(ink.count * Self.line), accuracy: 0.01, "\(name): the core's lines")
        XCTAssertEqual(found.ink.count, ink.count, "\(name): the drawn lines, ink \(found.ink)")
        for (at, (got, want)) in zip(found.ink, ink).enumerated() {
          XCTAssertEqual(got, want, accuracy: 12, "\(name): the ink of line \(at + 1)")
        }
      }
    }
  }

  /// The height of the box from the core, and how many device columns the ink of each drawn line spans.
  private func drawn(width: Int, wrap: String) throws -> (height: CGFloat, ink: [Int]) {
    // Smaller than a window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 40, y: 100, width: 300, height: 700))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(Self.scale)
    bake_native_doc_set_environment(doc, 0, Float(Self.scale), 0, "en", 2)
    let css = """
      .p { width: \(width)px; font-family: Arabic; font-size: 40px; line-height: \(Self.line)px; color: #111111;
        overflow-wrap: \(wrap) }
      .b { color: #cc0000 }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(paragraph, "class", 5, "p", 1)
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    for (i, text) in Self.parts.enumerated() {
      let part = try XCTUnwrap(bake_native_node_create(doc, 1))
      let name = i == 1 ? "b" : ""
      bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
      bake_native_node_set_text(part, text, text.utf8.count)
      bake_native_node_insert(paragraph, part, nil)
    }
    _ = bake_native_doc_commit(doc, 300, 700)
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    XCTAssertNil(label.inlinePaint, "SETUP: no pieces from the core")
    return (label.bounds.height, try inkOfLines(label))
  }

  /// Rows with ink that are less than 30 pt apart are one line: a dot stands closer to its letter, the next line does not.
  private func inkOfLines(_ label: BakeText) throws -> [Int] {
    label.contentScaleFactor = CGFloat(Self.scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(Self.scale)
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
      UIColor.white.setFill()
      context.fill(label.bounds.insetBy(dx: -1, dy: -1))
      label.drawText(in: label.bounds)
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    var lines: [(first: Int, last: Int, row: Int)] = []
    for row in 0..<height {
      // Dark and red ink both have little green.
      let columns = (0..<width).filter { bytes[(row * width + $0) * 4 + 1] < 128 }
      guard let first = columns.first, let last = columns.last else { continue }
      if let line = lines.last, row - line.row < 30 * Self.scale {
        lines[lines.count - 1] = (min(line.first, first), max(line.last, last), row)
      } else {
        lines.append((first, last, row))
      }
    }
    return lines.map { $0.last - $0.first + 1 }
  }

  /// The font of the parity pages, read as in a packaged app.
  private func fonts() throws -> BakeBundleFonts {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: dir, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    let file = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("tests/e2e/parity5/fonts/BakeParityArabic-Regular.ttf")
    try files.copyItem(at: file, to: dir.appendingPathComponent(file.lastPathComponent))
    let entry: [String: Any] = ["family": "Arabic", "weight": "400", "sources": [["url": file.lastPathComponent]]]
    try JSONSerialization.data(withJSONObject: ["fonts": [entry]]).write(to: dir.appendingPathComponent("manifest.json"))
    return BakeBundleFontsTable().open(dir)
  }
}
#endif
