#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Inline code in the cell of a table stands on the same baseline as the text of the cell beside it (#1170), whether
/// the cell has words around the code or the code alone.
///
/// Chromium 159.0.8154.6 drew the same cells with `system-ui` and `ui-monospace`: `padding: 7px 10px`, the text
/// `16px/23px`, the code `14.4px`. In a grid and in a flex row, beside a normal and beside a bold text, the ink of
/// every `Path` ends 49 device rows below the top of the row at scale 2, and 73 at scale 3. The text with the code is
/// 24 px high, the one without 23 px.
@MainActor
final class TableCellBaselineTests: XCTestCase {
  private enum Content: String, CaseIterable { case plain, code, words }

  func testCodeInACellOfAGrid() throws { try check(row: "grid", weight: 400) }
  func testCodeInACellBesideABoldText() throws { try check(row: "grid", weight: 700) }
  func testCodeInACellOfAFlexRow() throws { try check(row: "flex", weight: 400) }

  private func check(row: String, weight: Int) throws {
    for content in Content.allCases {
      for (scale, foot) in [(2, 49), (3, 73)] {
        let name = "\(row), \(weight), \(content), scale \(scale)"
        let found = try drawn(row: row, weight: weight, content: content, scale: scale)
        print("TableCell, \(name): \(found)")
        // One device row: Core Text and Skia smooth the edge of a letter differently.
        XCTAssertEqual(try XCTUnwrap(found.beside, "SETUP: blue ink"), foot, accuracy: 1, "\(name): the cell beside it")
        if content != .code {
          XCTAssertEqual(try XCTUnwrap(found.words, "SETUP: dark ink"), foot, accuracy: 1, "\(name): the words")
        }
        if content != .plain {
          XCTAssertEqual(try XCTUnwrap(found.code, "SETUP: red ink"), foot, accuracy: 1, "\(name): the code")
        }
      }
    }
  }

  /// The device rows from the top of the row to the end of the ink of each part, and the heights of the two texts.
  private func drawn(
    row: String, weight: Int, content: Content, scale: Int
  ) throws -> (beside: Int?, words: Int?, code: Int?, heights: [CGFloat]) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    // Smaller than the window and away from its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 120))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = CGFloat(scale)
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = """
      body { margin: 0 }
      .grid { display: grid; grid-template-columns: repeat(4, fit-content(320px)) }
      .flex { flex-direction: row }
      .cell { min-width: 48px; padding: 7px 10px }
      .text { font-family: System; font-size: 16px; line-height: 23px; color: #111111 }
      .beside { color: #0000cc; font-weight: \(weight) }
      .code { font-family: ui-monospace; font-size: 14.4px; color: #cc0000; background-color: transparent }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0, "SETUP: the styles")

    func add(_ tag: UInt32, _ name: String?, _ text: String?, to parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      if let name {
        bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      } else {
        bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      }
      if let text { bake_native_node_set_text(node, text, text.utf8.count) }
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let table = try add(0, row, nil, to: bake_native_doc_root(doc))
    let beside = try add(1, "text beside", "Path", to: try add(0, "cell", nil, to: table))
    let text = try add(1, "text", content == .plain ? "Path" : nil, to: try add(0, "cell", nil, to: table))
    if content == .words { _ = try add(1, nil, "the ", to: text) }
    if content != .plain { _ = try add(1, "code", "Path", to: text) }
    if content == .words { _ = try add(1, nil, " is", to: text) }
    _ = bake_native_doc_commit(doc, 240, 120)
    // The app does this after every commit. It gives a text of one style its font.
    root.host.applyEffects(doc: root.doc)

    let labels = try [beside, text].map { node in
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
      label.layoutIfNeeded()
      XCTAssertEqual(label.convert(CGPoint.zero, to: nil).y, 207, accuracy: 0.01, "SETUP: 7 px below the top of the row")
      return label
    }
    XCTAssertGreaterThan(
      labels[1].convert(CGPoint.zero, to: nil).x, labels[0].convert(CGPoint.zero, to: nil).x + 48, "SETUP: side by side")
    func foot(_ label: BakeText, _ isInk: (UInt8, UInt8, UInt8) -> Bool) throws -> Int? {
      try self.foot(of: label, scale: scale, isInk).map { $0 + 7 * scale }
    }
    return (
      try foot(labels[0]) { $2 > 150 && $0 < 61 && $1 < 61 },
      try foot(labels[1]) { max($0, $1, $2) < 61 },
      try foot(labels[1]) { $0 > 150 && $1 < 61 && $2 < 61 },
      labels.map(\.bounds.height)
    )
  }

  /// The device rows from the top of `label` to the end of its ink of one color.
  private func foot(of label: BakeText, scale: Int, _ isInk: (UInt8, UInt8, UInt8) -> Bool) throws -> Int? {
    let empty = try picture(of: label, scale: scale, withText: false)
    XCTAssertTrue(empty.bytes.allSatisfy { $0 == 255 }, "SETUP: a picture without the text is white to its edges")
    let (bytes, width, height) = try picture(of: label, scale: scale, withText: true)
    return (0..<height).last { row in
      (0..<width).contains { column in
        let at = (row * width + column) * 4
        return isInk(bytes[at], bytes[at + 1], bytes[at + 2])
      }
    }.map { $0 + 1 }
  }

  /// The pixels of `label` on white, four bytes each.
  private func picture(
    of label: BakeText, scale: Int, withText: Bool
  ) throws -> (bytes: [UInt8], width: Int, height: Int) {
    label.contentScaleFactor = CGFloat(scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(scale)
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { context in
      UIColor.white.setFill()
      // Past the edges too: a width a little over whole pixels gives the picture one more column.
      context.fill(label.bounds.insetBy(dx: -1, dy: -1))
      if withText { label.drawText(in: label.bounds) }
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    return (bytes, width, height)
  }
}
#endif
