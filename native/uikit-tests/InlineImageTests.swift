#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// An `Image` in a line of text: the label holds the view of the image. Where its box lies is checked against Chromium
/// in `bake-core/tests/inline_image.rs`.
@MainActor
final class InlineImageTests: XCTestCase {
  /// "Paid ", an image and " today", in a root that is offset and smaller than the window.
  @MainActor
  private final class Page {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    let root = BakeNativeRootView(frame: CGRect(x: 41, y: 130, width: 280, height: 300))
    let doc: OpaquePointer
    let line: OpaquePointer
    let link: OpaquePointer
    let icon: OpaquePointer

    init(_ css: String = "", link: String = "") throws {
      window.addSubview(root)
      window.isHidden = false
      doc = try XCTUnwrap(root.core)
      let sheet = """
        body { margin: 0 }
        .line { font-size: 16px; line-height: 24px; display: block; width: 260px }
        .icon { width: 16px; height: 16px }
        \(css)
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, sheet, sheet.utf8.count), 0)
      line = try XCTUnwrap(bake_native_node_create(doc, 1))
      self.link = try XCTUnwrap(bake_native_node_create(doc, 1))
      icon = try XCTUnwrap(bake_native_node_create(doc, 2))
      set(line, "class", "line")
      set(self.link, "class", link)
      set(icon, "class", "icon")
      set(icon, "alt", "Visa")
      try add("Paid ", to: line)
      bake_native_node_insert(self.link, icon, nil)
      try add(" today", to: self.link)
      bake_native_node_insert(line, self.link, nil)
      bake_native_node_insert(bake_native_doc_root(doc), line, nil)
      commit()
    }

    func set(_ node: OpaquePointer, _ key: String, _ value: String) {
      bake_native_node_set_attr(node, key, key.utf8.count, value, value.utf8.count)
    }

    func add(_ value: String, to parent: OpaquePointer) throws {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      set(node, "data-bake-text", "1")
      bake_native_node_set_text(node, value, value.utf8.count)
      bake_native_node_insert(parent, node, nil)
    }

    func commit() {
      _ = bake_native_doc_commit(doc, 280, 300)
      root.host.flushBindings()
      root.host.applyEffects(doc: root.doc)
      root.layoutIfNeeded()
    }

    func view(_ node: OpaquePointer) throws -> UIView {
      bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    }

    func label() throws -> BakeText { try XCTUnwrap(view(line) as? BakeText) }

    /// What UIKit gives a touch on `view` to.
    func hit(_ view: UIView) -> UIView? {
      window.hitTest(view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: window), with: nil)
    }

    func close() {
      root.destroy()
      window.isHidden = true
    }
  }

  func testTheLabelHoldsTheImageAndGivesItBack() throws {
    for link in ["", "chip"] {
      let page = try Page(".chip { display: inline-block; padding: 2px 6px; background-color: #eef0f4 }", link: link)
      defer { page.close() }
      let label = try page.label()
      let image = try page.view(page.icon)
      XCTAssertTrue(image is BakeImageView, link)
      XCTAssertTrue(image.superview === label, link)
      XCTAssertEqual(image.bounds.size, CGSize(width: 16, height: 16), link)
      XCTAssertEqual(label.rawText, "Paid  today", link)
      // The core finds the image where the view is, also in a root that does not start at the corner of the window.
      let center = image.convert(CGPoint(x: 8, y: 8), to: page.root)
      XCTAssertEqual(bake_native_doc_hit_test(page.doc, Float(center.x), Float(center.y)), page.icon, link)
      // The label draws the words where the core has them, on both sides of the image.
      let words = try XCTUnwrap(label.inlinePaint).fragments
      XCTAssertGreaterThan(words.count, 1, link)

      bake_native_node_remove(page.link, page.icon)
      page.commit()
      XCTAssertNil(image.superview, link)
      XCTAssertTrue(try page.label() === label, link)
      XCTAssertFalse(label.subviews.contains { !$0.bakeIsDecoration }, link)
    }
  }

  func testATouchFindsTheImageAlsoInATextThatTakesNone() throws {
    let page = try Page()
    defer { page.close() }
    let label = try page.label()
    let image = try page.view(page.icon)
    XCTAssertFalse(label.isUserInteractionEnabled)
    XCTAssertTrue(page.hit(image) === image)
    // The words beside it stay as they are without an image: nothing takes the touch.
    let word = label.convert(CGPoint(x: 4, y: 12), to: page.window)
    XCTAssertFalse(page.window.hitTest(word, with: nil) === label)
    // `pointer-events: none` is inherited by the image.
    page.set(page.line, "style", "pointer-events: none")
    page.commit()
    XCTAssertFalse(page.hit(image) === image)
  }

  func testAPressOnTheImageOfALinkIsHeardByTheLabel() throws {
    let page = try Page()
    defer { page.close() }
    page.set(page.link, "role", "link")
    bake_native_node_set_handlers(page.link, UInt32(BAKE_HANDLER_PRESS))
    page.commit()
    let label = try page.label()
    let hit = try XCTUnwrap(page.hit(page.view(page.icon)))
    // A recognizer hears the touches of the view it is on and of all views inside it.
    XCTAssertTrue(hit.isDescendant(of: label))
    XCTAssertTrue(label.gestureRecognizers?.contains { $0 is BakeNativeTapGesture } == true)
    let link = try XCTUnwrap(label.accessibilityElements as? [UIAccessibilityElement]).first { $0.accessibilityTraits == .link }
    XCTAssertEqual(link?.accessibilityLabel, "Visa today")
  }

  /// A box that sticks out of the paragraph moves the drawing of the text to a view of its own.
  func testTheImageStaysAboveATextThatIsDrawnInItsOwnView() throws {
    let css = ".tall { padding: 12px 4px; background-color: #eef0f4 }"
    let page = try Page(css, link: "tall")
    defer { page.close() }
    let label = try page.label()
    let image = try page.view(page.icon)
    for color in ["red", "blue"] {
      page.set(page.line, "style", "color: \(color)")
      page.commit()
      let drawing = try XCTUnwrap(label.overflowTextView, "the box of the span is higher than the line")
      let views = label.subviews
      let below = try XCTUnwrap(views.firstIndex { $0 === drawing })
      let above = try XCTUnwrap(views.firstIndex { $0 === image })
      XCTAssertLessThan(below, above, "\(color): the box of the span would hide the image")
    }
  }

  func testAnImageWithAPressIsAStopOfItsOwn() throws {
    let page = try Page()
    defer { page.close() }
    XCTAssertNil(try page.label().accessibilityElements)
    bake_native_node_set_handlers(page.icon, UInt32(BAKE_HANDLER_PRESS))
    page.commit()
    let stops = try XCTUnwrap(page.label().accessibilityElements as? [UIAccessibilityElement])
    XCTAssertEqual(stops.map { $0.accessibilityLabel?.trimmingCharacters(in: .whitespaces) }, ["Paid", "Visa", "today"])
    guard stops.count == 3 else { return XCTFail("\(stops.count) stops") }
    XCTAssertEqual(stops[1].accessibilityTraits, .image)
    // An image without a name says nothing, so it is no stop.
    page.set(page.icon, "alt", "")
    page.commit()
    let named = try XCTUnwrap(page.label().accessibilityElements as? [UIAccessibilityElement])
    XCTAssertEqual(named.map { $0.accessibilityLabel?.trimmingCharacters(in: .whitespaces) }, ["Paid", "today"])
  }
}
#endif
