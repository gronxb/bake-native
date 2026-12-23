#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A multiline field scrolls its text inside its box, as Chromium's `<textarea>` does, also without
/// `overflow` (#822). What the box paints outside itself (shadow, outline, ring) stays visible there.
@MainActor
final class TextAreaClipTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var node: OpaquePointer!
  private let box = CGRect(x: 40, y: 120, width: 200, height: 72)

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
  }

  /// Shows a field with nine lines of black blocks, scrolled so that a line crosses its upper edge.
  @discardableResult
  private func show(_ css: String, multiline: Bool = true) throws -> UIView {
    if root == nil {
      window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
      let owner = UIViewController()
      owner.view.backgroundColor = .white
      window.rootViewController = owner
      window.makeKeyAndVisible()
      root = BakeNativeRootView(frame: window.bounds)
      root.ignoresSafeArea = true
      owner.view.addSubview(root)
      let doc = try XCTUnwrap(root.doc)
      node = try XCTUnwrap(bake_native_node_create(doc, 5))
      if multiline { bake_native_node_set_attr(node, "multiline", 9, "true", 4) }
      bake_native_node_set_attr(node, "class", 5, "field", 5)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    }
    let doc = try XCTUnwrap(root.doc)
    let sheet = """
      .field {position:absolute;left:40px;top:120px;width:200px;height:72px;padding:0;
        font-size:16px;color:#000;background-color:#fff;\(css)}
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 320, 480)
    root.host.textScale = 1
    root.host.applyEffects(doc: doc)
    let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    XCTAssertEqual(view.convert(view.bounds, to: window), box)
    let blocks = String(repeating: "\u{2588}", count: multiline ? 12 : 60)
    if let area = view as? BakeTextArea {
      area.text = Array(repeating: blocks, count: 9).joined(separator: "\n")
      area.layoutIfNeeded()
      area.contentOffset = CGPoint(x: 0, y: 30)
    } else {
      (view as? BakeTextInput)?.text = blocks
    }
    window.layoutIfNeeded()
    return view
  }

  /// Red, green and blue of the window's pixels at 1x, as the screen shows them.
  private func picture() throws -> (Int, Int) -> (r: Int, g: Int, b: Int) {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let size = window.bounds.size
    let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      XCTAssertTrue(window.drawHierarchy(in: window.bounds, afterScreenUpdates: true))
    }
    let width = Int(size.width), height = Int(size.height)
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(try XCTUnwrap(image.cgImage), in: CGRect(origin: .zero, size: size))
    return { x, y in
      let i = (y * width + x) * 4
      return (Int(bytes[i]), Int(bytes[i + 1]), Int(bytes[i + 2]))
    }
  }

  /// The number of dark pixels in the box, and outside it.
  private func text(_ pixel: (Int, Int) -> (r: Int, g: Int, b: Int)) -> (inside: Int, outside: Int) {
    var count = (inside: 0, outside: 0)
    for y in 60..<260 {
      for x in 0..<320 where pixel(x, y).r < 60 && pixel(x, y).g < 60 && pixel(x, y).b < 60 {
        if box.contains(CGPoint(x: Double(x) + 0.5, y: Double(y) + 0.5)) { count.inside += 1 } else { count.outside += 1 }
      }
    }
    return count
  }

  func testScrolledTextStaysInsideTheBox() throws {
    for overflow in ["", "overflow:visible"] {
      let area = try show(overflow)
      XCTAssertTrue(area is BakeTextArea)
      let dark = text(try picture())
      XCTAssertGreaterThan(dark.inside, 1000, "the text is drawn at all (\(overflow))")
      XCTAssertEqual(dark.outside, 0, "text outside the box (\(overflow))")
    }
  }

  func testRoundedCornersCutTheScrolledText() throws {
    try show("border-radius:24px")
    let pixel = try picture()
    let dark = text(pixel)
    XCTAssertGreaterThan(dark.inside, 1000)
    XCTAssertEqual(dark.outside, 0)
    // The arc of a 24 px corner passes (47, 127); these points are outside it, in the box's square corner.
    for (x, y) in [(41, 121), (43, 122), (41, 190), (43, 189)] {
      XCTAssertGreaterThan(pixel(x, y).r, 200, "text in the corner at (\(x), \(y))")
    }
  }

  func testAShadowAndAnOutlineStayVisibleOutsideWhileTheTextIsClipped() throws {
    for (css, x, y) in [
      ("box-shadow:0 0 0 6px #f00", 37, 150),  // the ring that Tailwind's `ring-*` makes
      ("box-shadow:0 10px 0 0 #f00", 140, 197),
      ("box-shadow:0 10px 0 0 #f00, 0 -10px 0 0 #f00", 140, 115),
      ("outline:6px solid #f00", 37, 150),
    ] {
      try show(css)
      let pixel = try picture()
      let seen = pixel(x, y)
      XCTAssertGreaterThan(seen.r, 200, "\(css) at (\(x), \(y)): \(seen)")
      XCTAssertLessThan(seen.g, 80, "\(css) at (\(x), \(y)): \(seen)")
      let dark = text(pixel)
      XCTAssertGreaterThan(dark.inside, 1000, css)
      XCTAssertEqual(dark.outside, 0, css)
    }
    // Without them nothing stays behind.
    try show("")
    let pixel = try picture()
    for (x, y) in [(37, 150), (140, 197), (140, 115)] {
      XCTAssertGreaterThan(pixel(x, y).g, 240, "left behind at (\(x), \(y))")
    }
  }

  /// The picture outside the box is made once: a commit without a change, a key and scrolling keep it.
  func testCommitsTypingAndScrollingDoNotRedrawWhatIsOutside() throws {
    let area = try XCTUnwrap(try show("outline:6px solid #f00;box-shadow:0 10px 0 0 #f00") as? BakeTextArea)
    let doc = try XCTUnwrap(root.doc)
    let state = try XCTUnwrap(bakeAuxState(for: area, create: false))
    let host = try XCTUnwrap(state.effectsHostLayer)
    let image = try XCTUnwrap(state.effectsImageLayer)
    let drawn = try XCTUnwrap(image.contents) as AnyObject
    let place = host.frame
    func commit() {
      _ = bake_native_doc_commit(doc, 320, 480)
      root.host.applyEffects(doc: doc)
      window.layoutIfNeeded()
    }
    func assertKept(_ what: String) {
      XCTAssertTrue(state.effectsHostLayer === host, what)
      XCTAssertTrue(state.effectsImageLayer === image, what)
      XCTAssertTrue(image.contents as AnyObject === drawn, "\(what): a new picture")
      XCTAssertEqual(host.frame, place, what)
    }
    for _ in 0..<10 { commit() }
    assertKept("ten commits without a change")
    for key in ["a", "b", "\n"] {
      area.insertText(key)
      commit()
    }
    assertKept("typing")
    for y in stride(from: 0, through: 60, by: 10) {
      area.contentOffset = CGPoint(x: 0, y: y)
      window.layoutIfNeeded()
    }
    assertKept("scrolling")
    // Calibration: another outline is another picture.
    try show("outline:4px solid #f00")
    XCTAssertFalse(state.effectsImageLayer?.contents as AnyObject === drawn)
  }

  func testAnUnequalBorderComesBackAfterAnOutline() throws {
    let border = "border-style:solid;border-color:#00f;border-width:2px 2px 8px 2px;"
    for outline in ["", "outline:6px solid #f00", ""] {
      try show(border + outline)
      let seen = try picture()(140, 188)
      XCTAssertGreaterThan(seen.b, 200, "border with '\(outline)': \(seen)")
      XCTAssertLessThan(seen.r, 80, "border with '\(outline)': \(seen)")
    }
  }

  /// A single-line field already kept its text inside; it still does, with its corners and its shadow.
  func testASingleLineFieldKeepsItsTextInsideAndItsShadowOutside() throws {
    let field = try show("border-radius:12px;box-shadow:0 10px 0 0 #f00", multiline: false)
    XCTAssertTrue(field is BakeTextInput)
    let pixel = try picture()
    let dark = text(pixel)
    XCTAssertGreaterThan(dark.inside, 1000)
    XCTAssertEqual(dark.outside, 0)
    XCTAssertGreaterThan(pixel(140, 197).r, 200)
    XCTAssertLessThan(pixel(140, 197).g, 80)
  }
}
#endif
