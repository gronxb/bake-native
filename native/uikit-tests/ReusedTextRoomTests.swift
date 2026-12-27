#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The room around a text whose letters are higher than its lines, on a label that stays while its style changes, and
/// for a text without ink (#532).
@MainActor
final class ReusedTextRoomTests: XCTestCase {
  // Each word is a line of its own at 80 px. A line is less than half as high as the letters.
  private let heading = "font-size: 29.12px; line-height: 14px; font-weight: 600;"
  // UIKit keeps an attributed text for a label with it.
  private let spaced = "letter-spacing: 1px;"

  /// A box with the text "Big gap", in a root away from the window's corner. The text is written once, so the core
  /// sends it again only when it has a reason to. `pressed` is its style while a finger is on it.
  private func withBox(
    css: String, pressed: String = "", body: (_ root: BakeNativeRootView, _ node: OpaquePointer) throws -> Void
  ) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 240, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_attr(node, "class", 5, "box", 3)
    bake_native_node_set_text(node, "Big gap", 7)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let sheet = """
      body { margin: 0 }
      .box {
        position: absolute; left: 100px; top: 40px; width: 80px; color: black; font-family: system-ui; \(heading) \(css)
      }
      .box:active { \(pressed) }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    try body(root, node)
  }

  private func label(of node: OpaquePointer) throws -> BakeText {
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
    XCTAssertNil(label.inlinePaint, "SETUP: the host breaks this text")
    return label
  }

  /// One label with each of `styles` in turn. A new `style` attribute makes the core send the text again.
  private func withLabel(
    _ styles: [String], css: String = "", check: (_ index: Int, _ label: BakeText) throws -> Void
  ) throws {
    try withBox(css: css) { root, node in
      var first: BakeText?
      for (index, style) in styles.enumerated() {
        bake_native_node_set_attr(node, "style", 5, style, style.utf8.count)
        root.commitForTesting(width: 240, height: 200)
        let label = try self.label(of: node)
        XCTAssertTrue(first == nil || first === label, "SETUP: the same label")
        first = label
        try check(index, label)
      }
    }
  }

  /// The rows with ink, in points from the top of `label`'s box. The label and its second view draw inside their own
  /// bounds only, as in their layers.
  private func ink(_ label: BakeText) throws -> [CGFloat] { try XCTUnwrap(inkIfAny(label), "no ink") }

  private func inkIfAny(_ label: BakeText) throws -> [CGFloat]? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(label.textScale)
    format.opaque = false
    let above: CGFloat = 20
    let area = CGRect(x: -20, y: -above, width: 140, height: 100)
    let image = UIGraphicsImageRenderer(bounds: area, format: format).image { context in
      for view in [label, label.overflowTextView].compactMap({ $0 as UIView? }) {
        context.cgContext.saveGState()
        if view !== label { context.cgContext.translateBy(x: view.frame.minX, y: view.frame.minY) }
        context.cgContext.clip(to: CGRect(origin: .zero, size: view.bounds.size))
        view.draw(view.bounds)
        context.cgContext.restoreGState()
      }
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var alpha = [UInt8](repeating: 0, count: width * height)
    try alpha.withUnsafeMutableBytes { bytes in
      let ctx = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue
      ))
      ctx.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    guard let first = alpha.firstIndex(where: { $0 > 127 }), let last = alpha.lastIndex(where: { $0 > 127 }) else {
      return nil
    }
    return [CGFloat(first / width) / format.scale - above, CGFloat(last / width + 1) / format.scale - above]
  }

  /// A press changes only the style, so the core does not send the text again, unless its lines run out of the box.
  func testTheLettersShowAgainAfterAPressThatClips() throws {
    for css in ["", spaced, "height: 20px;", "height: 20px; \(spaced)"] {
      try withBox(css: css, pressed: "overflow: hidden;") { root, node in
        bake_native_node_set_handlers(node, UInt32(BAKE_HANDLER_PRESS | BAKE_HANDLER_PRESS_STATE))
        root.commitForTesting(width: 240, height: 200)
        let label = try self.label(of: node)
        let whole = try ink(label)
        XCTAssertLessThan(whole[0], -1, "SETUP: the letters begin above the box, \(css)")
        XCTAssertGreaterThan(whole[1], 31, "SETUP: the letters end below the box, \(css)")

        var now: UInt64 = 1000
        root.touchStream.clock = { now }
        root.touchStream.down(at: CGPoint(x: 110, y: 50), surface: .page, facts: [], place: nil)
        now = 1100
        root.touchStream.wakeUp()
        XCTAssertTrue(label.lastOverflowClip, "SETUP: pressed, \(css)")
        XCTAssertNil(label.overflowTextView, css)
        now = 1200
        root.touchStream.lift(at: CGPoint(x: 110, y: 50))
        now = 1400
        root.touchStream.wakeUp()
        XCTAssertFalse(label.lastOverflowClip, "SETUP: let go, \(css)")
        XCTAssertTrue(try self.label(of: node) === label, "SETUP: the same label")
        XCTAssertEqual(try ink(label), whole, css)
      }
    }
  }

  /// The same with a new `style` attribute, which sends the text again.
  func testTheLettersShowAgainWhenTheBoxStopsClipping() throws {
    for css in ["", spaced, "height: 20px;"] {
      var whole: [CGFloat] = []
      try withLabel(["overflow: visible;", "overflow: hidden;", "overflow: visible;"], css: css) { index, label in
        let rows = try ink(label)
        if index == 0 {
          whole = rows
          XCTAssertLessThan(rows[0], -1, "SETUP: the letters begin above the box, \(css)")
          XCTAssertGreaterThan(rows[1], 31, "SETUP: the letters end below the box, \(css)")
        } else if index == 1 {
          XCTAssertNil(label.overflowTextView, css)
          XCTAssertGreaterThanOrEqual(rows[0], 0, css)
          XCTAssertLessThanOrEqual(rows[1], 28, css)
        } else {
          XCTAssertEqual(rows, whole, css)
        }
      }
    }
  }

  /// A text without ink has nothing to draw outside its box, also when it has more lines than its box. A shadow is ink
  /// in a color of its own. Each step is the next style of one label, so the room also comes back.
  func testATextWithoutInkGetsNoSecondView() throws {
    let steps = [
      ("", true), ("visibility: hidden;", false), ("", true), ("color: transparent;", false),
      ("color: transparent; text-shadow: 0 2px 0 black;", true), ("color: transparent;", false), ("", true),
    ]
    // The last two are one line, and a font of its own, which gets a second view for any ink.
    for css in ["", spaced, "height: 14px;", "width: 200px;", "font-family: 'Helvetica Neue';"] {
      try withLabel(steps.map(\.0), css: css) { index, label in
        let name = "\(css) step \(index): \(steps[index].0)"
        XCTAssertEqual(label.overflowTextView != nil, steps[index].1, name)
      }
      var counted = 0
      try withLabel(["visibility: hidden;"], css: css) { _, _ in counted = BakeTextLines.shared.countedTexts }
      try withLabel(["visibility: hidden;"], css: css) { _, _ in
        XCTAssertEqual(BakeTextLines.shared.countedTexts, counted, "no line is counted, \(css)")
      }
    }
  }

  /// A hidden text has no shadow either. One with a transparent color has.
  func testAHiddenTextHasNoShadow() throws {
    let shadow = "text-shadow: 0 2px 0 black;"
    for css in [shadow, shadow + "height: 14px;", shadow + "width: 200px;"] {
      var shown: [CGFloat] = []
      let styles = ["", "visibility: hidden;", "", "color: transparent;"]
      try withLabel(styles, css: css) { index, label in
        let name = "\(css) step \(index): \(styles[index])"
        let rows = try inkIfAny(label)
        switch index {
        case 0: shown = try XCTUnwrap(rows, name)
        case 1:
          XCTAssertNil(rows, name)
          XCTAssertNil(label.overflowTextView, name)
        case 2: XCTAssertEqual(rows, shown, name)
        default: XCTAssertNotNil(rows, name)
        }
      }
    }
  }

  /// A label that moves to a screen of another scale keeps the room that it has until its next layout. It must hold the
  /// letters there too. A new label at that scale says where they are.
  func testTheRoomHoldsTheLettersAtAnotherScale() throws {
    func label(_ spacing: Float, scale: CGFloat) -> BakeText {
      var meta = bake_text_meta()
      (meta.argb, meta.font_size, meta.line_height, meta.weight) = (0xFF00_0000, 29.12, 14, 600)
      meta.letter_spacing = spacing
      let label = BakeText(frame: CGRect(x: 0, y: 0, width: 80, height: 28))
      label.contentScaleFactor = scale
      label.applyFrame(label.frame)
      label.applyText("Big gap", meta: meta)
      return label
    }
    for spacing: Float in [0, 1] {
      for (before, after): (CGFloat, CGFloat) in [(3, 2), (2, 3), (3, 1), (1, 3)] {
        let name = "from \(before) to \(after), letter spacing \(spacing)"
        let wanted = try ink(label(spacing, scale: after))
        XCTAssertLessThan(wanted[0], -1, "SETUP: \(name)")
        let moved = label(spacing, scale: before)
        let view = try XCTUnwrap(moved.overflowTextView, name)
        moved.contentScaleFactor = after
        XCTAssertEqual(moved.textScale, Double(after), "SETUP: \(name)")
        XCTAssertEqual(try ink(moved), wanted, name)
        // Clipped and shown again at the new scale.
        var visual = bake_applied_visual()
        visual.opacity = 1
        for clips: UInt8 in [1, 0] {
          visual.overflow_clip = clips
          moved.applyVisual(visual)
          XCTAssertEqual(moved.overflowTextView == nil, clips == 1, name)
        }
        XCTAssertFalse(view === moved.overflowTextView, "SETUP: a new second view, \(name)")
        XCTAssertEqual(try ink(moved), wanted, "after a clip, \(name)")
      }
    }
  }
}
#endif
