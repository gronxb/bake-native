#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A word that is wider than its box of fixed width and height sticks out whole, also when a new text brings it, and the
/// scroll view around it reaches its last line. In a root that is smaller than the window and not at its corner. The lines
/// are those of `fixed_box_wide_words.rs`, and `FixedBoxWordDeviceTest` has the same texts on Android.
@MainActor
final class FixedBoxWordTests: XCTestCase {
  /// A text in the box of 40 x 20: its lines of 20, and whether a word of it is wider than the box.
  private struct Step {
    let text: String
    let lines: Int
    let sticksOut: Bool
  }

  private let steps = [
    Step(text: "a b", lines: 1, sticksOut: false),
    Step(text: "a extraordinary b", lines: 3, sticksOut: true),
    Step(text: "a b", lines: 1, sticksOut: false),
    Step(text: "$64,231.50", lines: 1, sticksOut: true),
    Step(text: "$64,232.75", lines: 1, sticksOut: true),
    Step(text: "$1", lines: 1, sticksOut: false),
    Step(text: "a incomprehensible b", lines: 3, sticksOut: true),
  ]

  /// What a page shows. The ink is in points of the window, the end is the largest offset of the scroll view.
  private struct Seen: Equatable {
    let pieces: [BakeInlineTextFragment]
    let ink: CGRect
    let place: CGRect
    let offset: CGFloat
    let end: CGFloat
  }

  /// The box of the text in the window: the root is at 60, 200 and the scroll view at 30, 20 in it.
  private let box = CGRect(x: 90, y: 220, width: 40, height: 20)

  @MainActor
  private final class Page {
    let window: UIWindow
    let root: BakeNativeRootView
    let doc: OpaquePointer
    let scroll: OpaquePointer
    let text: OpaquePointer

    init(_ words: String) throws {
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 260, height: 200))
      let owner = UIViewController()
      window.rootViewController = owner
      window.makeKeyAndVisible()
      root.ignoresSafeArea = true
      owner.view.addSubview(root)
      root.layoutIfNeeded()
      let doc = try XCTUnwrap(root.core)
      let scroll = try XCTUnwrap(bake_native_node_create(doc, 3))
      let text = try XCTUnwrap(bake_native_node_create(doc, 1))
      let css = """
        body { margin: 0 }
        .scroll { position: absolute; left: 30px; top: 20px; width: 200px; height: 40px; overflow: scroll }
        .box { flex-shrink: 0; width: 40px; height: 20px; font-family: system-ui; font-size: 16px; line-height: 20px; color: #ff0000 }
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      bake_native_node_set_attr(scroll, "class", 5, "scroll", 6)
      bake_native_node_set_attr(text, "class", 5, "box", 3)
      bake_native_node_insert(bake_native_doc_root(doc), scroll, nil)
      bake_native_node_insert(scroll, text, nil)
      (self.window, self.root, self.doc, self.scroll, self.text) = (window, root, doc, scroll, text)
      write(words)
    }

    /// Writes the text and commits it. The label gets the font that the core measures with, as in the app.
    func write(_ words: String) {
      bake_native_node_set_text(text, words, words.utf8.count)
      root.commitForTesting(width: 260, height: 200)
    }

    func close() {
      root.destroy()
      window.isHidden = true
    }

    /// What the page shows now. Leaves the scroll view at its end.
    func seen() async throws -> Seen {
      window.layoutIfNeeded()
      for _ in 0..<3 { await drainMainQueue() }
      window.layoutIfNeeded()
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(text))) as? BakeText)
      let scroller = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(scroll))) as? UIScrollView)
      let offset = scroller.contentOffset.y
      let ink = try redLetters()
      let end = max(0, scroller.contentSize.height - scroller.bounds.height)
      let place = label.convert(label.bounds, to: nil)
      scroller.contentOffset.y = end
      return Seen(pieces: label.inlinePaint?.fragments ?? [], ink: ink, place: place, offset: offset, end: end)
    }

    /// The place of the red letters in the window.
    private func redLetters() throws -> CGRect {
      let (width, height) = (Int(window.bounds.width), Int(window.bounds.height))
      var bytes = [UInt8](repeating: 0, count: width * height * 4)
      try bytes.withUnsafeMutableBytes { buffer in
        let context = try XCTUnwrap(CGContext(
          data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.translateBy(x: 0, y: CGFloat(height))
        context.scaleBy(x: 1, y: -1)
        window.layer.render(in: context)
      }
      var ink = CGRect.null
      for y in 0..<height {
        for x in 0..<width {
          let at = (y * width + x) * 4
          guard bytes[at + 3] > 150, bytes[at] > 150, bytes[at + 1] < 110, bytes[at + 2] < 110 else { continue }
          ink = ink.union(CGRect(x: x, y: y, width: 1, height: 1))
        }
      }
      return ink
    }
  }

  /// What is wrong with the page.
  private func wrong(_ step: Step, _ seen: Seen) -> [String] {
    var wrong: [String] = []
    func check(_ right: Bool, _ what: String) { if !right { wrong.append(what) } }
    let ink = seen.ink
    check(seen.place == box, "the box is at \(seen.place), not \(box)")
    let lines = Set(seen.pieces.map(\.line)).count, placed = step.sticksOut ? step.lines : 0
    check(lines == placed, "the core placed \(lines) lines, not \(placed)")
    check(ink.minX >= box.minX - 1 && ink.minX <= box.minX + 6, "the ink starts at \(ink.minX), the box at \(box.minX)")
    check(
      step.sticksOut ? ink.maxX > box.maxX + 20 : ink.maxX <= box.maxX, "the ink ends at \(ink.maxX), the box at \(box.maxX)"
    )
    // The scroll view shows two lines.
    let bottom = box.minY + CGFloat(20 * min(step.lines, 2))
    check(ink.maxY > bottom - 20 && ink.maxY <= bottom + 1, "the ink ends at \(ink.maxY), its lines at \(bottom)")
    let end = CGFloat(max(0, 20 * step.lines - 40))
    check(abs(seen.end - end) < 0.5, "the scroll view ends at \(seen.end), not \(end)")
    check(seen.offset == 0, "the scroll view is at \(seen.offset)")
    return wrong
  }

  func testANewWordThatIsTooWideSticksOutInARootThatIsNotTheWindow() async throws {
    let page = try Page(steps[0].text)
    defer { page.close() }
    let place = page.root.convert(page.root.bounds, to: nil)
    XCTAssertEqual(place, CGRect(x: 60, y: 200, width: 260, height: 200), "SETUP: the root is not at the corner")
    var written: [Seen] = []
    for (n, step) in steps.enumerated() {
      if n > 0 { page.write(step.text) }
      written.append(try await page.seen())
    }
    var wrong: [String] = []
    for (n, (step, seen)) in zip(steps, written).enumerated() {
      let new = try Page(step.text)
      let first = try await new.seen()
      new.close()
      wrong += self.wrong(step, seen).map { "\(n), \(step.text): \($0)" }
      if seen != first { wrong.append("\(n), \(step.text): \(seen), in a new page \(first)") }
    }
    XCTAssertEqual(wrong, [])
  }
}
#endif
