#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

#if BAKE_DRAWN_LINES
/// The count a parity build reports is the one of the last draw, and only while it is still true.
@MainActor
final class BakeTextDrawnLinesTests: XCTestCase {
  private func label(_ text: String, width: CGFloat, height: CGFloat, maxLines: UInt8 = 0) -> BakeText {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: width, height: height))
    var meta = bake_text_meta()
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.max_lines = maxLines
    meta.argb = 0xFF12_3456
    label.applyText(text, meta: meta)
    return label
  }

  /// Draws what UIKit draws: the label, and the overlay that paints for it when ink needs room outside
  /// the label's box. One line in a tight line box is such a text.
  private func draw(_ label: BakeText) {
    _ = UIGraphicsImageRenderer(size: label.bounds.size).image { _ in
      label.draw(label.bounds)
      if let overlay = label.overflowTextView { overlay.draw(overlay.bounds) }
    }
  }

  func testCountsTheLinesItDrew() {
    for (text, width, maxLines, want) in [
      ("one", 200, 0, 1),
      ("one\ntwo\nthree", 200, 0, 3),
      ("one\ntwo\nthree", 200, 2, 2),
      ("wwwwww wwwwww wwwwww", 90, 0, 3),
    ] as [(String, CGFloat, UInt8, Int)] {
      let label = label(text, width: width, height: 60, maxLines: maxLines)
      XCTAssertNil(label.drawnLines, "not drawn yet")
      draw(label)
      XCTAssertEqual(label.drawnLines, want, text)
    }
  }

  /// A text a little too wide for a box one line high stays on one line here, where the core counts
  /// two. The dump has to show that.
  func testShowsOneLineWhereTheToleranceKeepsIt() {
    let text = "office hours"
    let width = (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 16)]).width
    let label = label(text, width: width - 1, height: 20)
    draw(label)
    XCTAssertEqual(label.drawnLines, 1)
  }

  func testAChangeDropsTheOldCount() {
    let changes: [(String, (BakeText) -> Void)] = [
      ("text", { $0.rawText = "other" }),
      ("width", { $0.frame.size.width = 50 }),
      ("line limit", { $0.lastMaxLines = 1 }),
      ("font", { $0.font = .systemFont(ofSize: 30) }),
    ]
    for (name, change) in changes {
      let label = label("one\ntwo", width: 200, height: 40)
      draw(label)
      XCTAssertEqual(label.drawnLines, 2)
      change(label)
      XCTAssertNil(label.drawnLines, name)
    }
  }

  /// `UILabel` paints justified text. Its lines are unknown, not the ones of an earlier draw.
  func testTextThatUILabelPaintsHasNoCount() {
    let label = label("one\ntwo", width: 200, height: 40)
    draw(label)
    label.textAlignment = .justified
    draw(label)
    XCTAssertNil(label.drawnLines)
  }

  /// A root inside a card: away from the window's corner and smaller than the window. The text wraps
  /// in the root's width, and the dump counts what was drawn there.
  func testCountsInARootThatIsOffsetAndSmallerThanTheWindow() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 120, height: 300))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    let text = "wwwwww wwwwww wwwwww"
    bake_native_node_set_text(node, text, text.utf8.count)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let short = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_text(short, "one", 3)
    bake_native_node_insert(bake_native_doc_root(doc), short, nil)
    let css = "body { margin: 0 } bake-text { font-size: 16px; line-height: 20px }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 120, 300)

    func dumped(_ text: String) throws -> [String: Any] {
      let nodes = try XCTUnwrap(root.e2eLayoutDump()?["nodes"] as? [[String: Any]])
      return try XCTUnwrap(nodes.first { $0["text"] as? String == text })
    }
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
    XCTAssertEqual(label.convert(label.bounds, to: nil).origin.x, 60, accuracy: 0.5)
    label.drawnLinesRecord = nil
    XCTAssertNil(try dumped(text)["drawnLines"], "not drawn yet")
    draw(label)
    let drawn = try dumped(text)
    XCTAssertEqual(drawn["lines"] as? Int, 3)
    XCTAssertEqual(drawn["drawnLines"] as? Int, 3)

    // UIKit's own display pass, not a call of the painter: the overlay draws, and the label has the count.
    let shortLabel = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(short))) as? BakeText)
    let overlay = try XCTUnwrap(shortLabel.overflowTextView)
    shortLabel.drawnLinesRecord = nil
    overlay.setNeedsDisplay()
    overlay.layer.displayIfNeeded()
    XCTAssertEqual(try dumped("one")["drawnLines"] as? Int, 1)
  }

  /// A text with texts inside is drawn from the pieces of the core. The dump says so once they are drawn, and gives
  /// no count of an earlier draw.
  func testAParagraphSaysThatItDrawsTheLinesOfTheCore() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 120, height: 300))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let doc = try XCTUnwrap(root.core)
    let paragraph = try XCTUnwrap(bake_native_node_create(doc, 1))
    for piece in ["wwwwww ", "wwwwww wwwwww"] {
      let child = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_text(child, piece, piece.utf8.count)
      bake_native_node_insert(paragraph, child, nil)
    }
    bake_native_node_insert(bake_native_doc_root(doc), paragraph, nil)
    let css = "body { margin: 0 } bake-text { font-size: 16px; line-height: 20px }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 120, 300)

    func dumped() throws -> [String: Any] {
      let nodes = try XCTUnwrap(root.e2eLayoutDump()?["nodes"] as? [[String: Any]])
      return try XCTUnwrap(nodes.first { $0["path"] as? String == "0" })
    }
    let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(paragraph))) as? BakeText)
    label.inlinePaint?.textDirty = true
    XCTAssertNil(try dumped()["coreLines"], "not drawn yet")
    draw(label)
    let drawn = try dumped()
    XCTAssertEqual(drawn["coreLines"] as? Bool, true, "\(drawn)")
    XCTAssertNil(drawn["drawnLines"])
  }

  /// A `left` that makes a view of `width` round down at `scale`. The left edge has to round up and the right
  /// one down, so the fraction of the left edge lies from a half up to one and a half less the fraction of the
  /// width, without that end itself. This takes the middle. The core cuts `left` to 1/64 CSS px, so only those count.
  private func leftThatRoundsDown(_ width: Double, scale: Double) -> Double {
    func fraction(_ v: Double) -> Double { v - v.rounded(.down) }
    let middle = 1 - (fraction(width * scale) + 1.0 / 64) / 2
    func distance(_ left: Double) -> Double { abs(fraction(left * scale) - middle) }
    let lefts: [Double] = (0..<64).map { 20 + Double($0) / 64 }
    return lefts.min { distance($0) < distance($1) } ?? 20
  }

  /// Rounding to device pixels can make the view narrower than its text. The lines must stay the ones the
  /// core laid out in the exact box: `app-inline` lost "break" (144.245 in a view of 144) and `navigation`
  /// lost "title" (90.14 in 90). Each text here is exactly as wide as its widest piece, and its left
  /// edge makes the view round down.
  func testAViewRoundedNarrowerThanItsTextKeepsTheLinesOfTheCore() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 320, height: 200))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let scale = Double(window.screen.scale)
    var widestGap = 0.0
    for (text, widest) in [("wraps\nafter a forced break", "after a forced break"), ("Large title", "Large")] {
      bake_native_node_set_text(node, text, text.utf8.count)
      for size in 14...24 {
        let font = BakeRootFonts.unopened.font(size: CGFloat(size), weight: 400)
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: widest, attributes: [.font: font]))
        let width = BakeTextMeasure.width(advance: BakeTextMeasure.advance(line), scale: scale)
        let left = leftThatRoundsDown(width, scale: scale)
        let css = """
          body { margin: 0 }
          bake-text {
            position: absolute; top: 0; left: \(left)px; width: \(width)px;
            font-size: \(size)px; line-height: 30px; white-space: pre-line;
          }
          """
        XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
        _ = bake_native_doc_commit(doc, 320, 200)

        let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
        let what = "\(text) at \(size)px, \(width) in \(label.bounds.width), left \(left)"
        XCTAssertLessThanOrEqual(Double(label.bounds.width), width + 0.001, what)
        widestGap = max(widestGap, width - Double(label.bounds.width))
        XCTAssertEqual(Double(label.bounds.height), 60, accuracy: 0.001, "the core has two lines: \(what)")
        draw(label)
        XCTAssertEqual(label.drawnLines, 2, what)
      }
    }
    XCTAssertGreaterThan(widestGap, 0.1, "no view was clearly narrower than its text, so the test shows nothing")
  }

  func testTheDumpGetsTheCountOfTheNodeThatHasTheText() throws {
    let raw = """
      { "nodes": [
        { "path": "0", "lines": null, "node_ptr": 1 },
        { "path": "0/0", "lines": 2, "node_ptr": 2, "text_node_ptr": 3 },
        { "path": "0/1", "lines": 1, "node_ptr": 4 }
      ] }
      """
    let out = BakeLayoutDumpLogic.addDrawnLines(jsonString: raw, fromCore: { $0 == 1 || $0 == 4 }) { [1: 9, 2: 9, 3: 1][$0] }
    let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any])
    let nodes = try XCTUnwrap(obj["nodes"] as? [[String: Any]])
    XCTAssertEqual(nodes.map { $0["drawnLines"] as? Int }, [nil, 1, nil])
    XCTAssertEqual(nodes.map { $0["coreLines"] as? Bool }, [true, nil, true])
  }
}
#else
@MainActor
final class BakeTextDrawnLinesTests: XCTestCase {
  func testANormalBuildRecordsNothing() {
    let names = Mirror(reflecting: BakeText(frame: .zero)).children.compactMap(\.label)
    XCTAssertTrue(names.contains("rawText"))
    XCTAssertFalse(names.contains("drawnLinesRecord"))
  }
}
#endif
#endif
