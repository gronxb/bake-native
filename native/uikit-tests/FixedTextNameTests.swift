#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// VoiceOver reads the text that is on the screen, whatever the size of its box.
@MainActor
final class FixedTextNameTests: XCTestCase {
  private let old = "held 0: none"
  private let new = "held 1: 354 ms"
  private let long = "held 1: events 354 ms, handlers 352 ms, and more words than two lines of this box can show"

  func testAFreeBoxTellsItsNewText() throws { try check(free, new) }
  func testAFixedBoxTellsItsNewText() throws { try check(fixed, new) }
  func testAFixedBoxTellsItsNewTextWhenThatWraps() throws { try check(fixed, long) }
  func testAFreeClampedTextTellsAllOfIt() throws { try check(free + "; -webkit-line-clamp: 1; overflow: hidden", long) }
  func testAFixedClampedTextTellsAllOfIt() throws { try check(fixed + "; -webkit-line-clamp: 1; overflow: hidden", long) }

  func testATextKeepsTheLabelOfTheApp() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, attributes: ["aria-label": "Price"])
      XCTAssertEqual(try page.name(page.text), "Price", size)
      page.set(new)
      XCTAssertEqual(try page.name(page.text), "Price", size)
      page.root.destroy()
    }
  }

  func testAButtonTellsTheNewTextInside() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, inButton: true)
      XCTAssertEqual(try page.name(page.button), old, size)
      page.set(new)
      XCTAssertEqual(try page.name(page.button), new, size)
      page.root.destroy()
    }
  }

  func testAButtonAroundAGroupTellsTheNewTextInside() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, inButton: true, inGroup: true)
      XCTAssertEqual(try page.name(page.button), old, size)
      for next in [new, "", old] {
        page.set(next)
        XCTAssertEqual(try page.name(page.button) ?? "", next, size)
      }
      page.root.destroy()
    }
  }

  func testAHeadingTellsItsNewTextAndKeepsItsLevel() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, attributes: ["role": "heading", "aria-level": "2"])
      page.set(new)
      XCTAssertEqual(try page.name(page.text), new, size)
      let read = try XCTUnwrap(page.view(page.text).accessibilityAttributedLabel)
      XCTAssertEqual(read.string, new, size)
      let level = read.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil) as? Int
      XCTAssertEqual(level, 2, size)
      page.root.destroy()
    }
  }

  func testAHeadingThatBecomesPlainLosesItsLevel() throws {
    for own in [nil, "Price"] {
      let page = try Page(fixed, old, attributes: ["role": "heading", "aria-level": "2"])
      page.remove("role")
      page.remove("aria-level")
      if let own { bake_native_node_set_attr(page.text, "aria-label", 10, own, own.utf8.count) }
      page.set(new)
      XCTAssertEqual(try page.name(page.text), own ?? new)
      let read = try XCTUnwrap(page.view(page.text).accessibilityAttributedLabel)
      XCTAssertNil(read.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil), own ?? "no own name")
      page.root.destroy()
    }
  }

  func testSpecialCharactersAreToldAsTheAppWroteThem() throws {
    for size in [free, fixed] {
      for next in ["a\tb", "10\u{a0}km", "hyphen\u{ad}ation"] { try check(size, next) }
    }
  }

  func testAnUpperCaseTextIsToldAsShown() throws {
    for size in [free, fixed] {
      let page = try Page(size + "; text-transform: uppercase", old)
      page.set(new)
      XCTAssertEqual(try page.name(page.text), "HELD 1: 354 MS", size)
      page.root.destroy()
    }
  }

  func testAParagraphTellsAllItsWords() throws {
    // With an id the host is told about the paragraph and makes it a stop for VoiceOver.
    let page = try Page("display: block; width: 300px", nil, attributes: ["id": "paragraph"])
    defer { page.root.destroy() }
    let first = try page.run("Paid ")
    let bold = try page.run("30 EUR")
    bake_native_node_set_attr(bold, "style", 5, "font-weight: 700", 16)
    _ = try page.run(" today")
    page.commit()
    XCTAssertEqual(try page.name(page.text), "Paid 30 EUR today")
    page.set("Got ", in: first)
    XCTAssertEqual(try page.name(page.text), "Got 30 EUR today")
    page.set("40 EUR", in: bold)
    XCTAssertEqual(try page.name(page.text), "Got 40 EUR today")
  }

  /// A paragraph without an id, a label or a press costs no call, so UIKit decides whether it is a stop.
  /// This test shows that it gives the same answer as for a bare label.
  func testAParagraphIsLeftToUIKit() throws {
    let page = try Page("display: block; width: 300px", nil)
    defer { page.root.destroy() }
    _ = try page.run("Paid ")
    let last = try page.run("today")
    page.commit()
    page.set("yesterday", in: last)
    let view = try XCTUnwrap(page.view(page.text) as? BakeText)
    XCTAssertEqual(view.accessibilityLabel, "Paid yesterday")
    XCTAssertEqual(view.isAccessibilityElement, UILabel().isAccessibilityElement)
    XCTAssertNil(view.accessibilityElements)
    XCTAssertFalse(view.accessibilityElementsHidden)
  }

  /// With an image inside, every piece of text is a view of its own. VoiceOver goes through them in
  /// the order they are read, so together they tell all the words.
  func testTextsAroundAnImageTellAllWordsInOrder() throws {
    let page = try Page("display: block; width: 300px", nil, attributes: ["id": "paragraph"])
    defer { page.root.destroy() }
    let first = try page.run("Paid ")
    let image = try XCTUnwrap(bake_native_node_create(page.doc, 2))
    let box = "display: inline-block; width: 16px; height: 16px"
    bake_native_node_set_attr(image, "style", 5, box, box.utf8.count)
    bake_native_node_set_attr(image, "alt", 3, "Visa", 4)
    bake_native_node_insert(page.text, image, nil)
    _ = try page.run(" 30 EUR ")
    let last = try page.run("today")
    page.commit()
    XCTAssertEqual(try page.read().map(\.words), ["Paid", "Visa", "30 EUR", "today"])
    page.set("Got ", in: first)
    XCTAssertEqual(try page.read().map(\.words), ["Got", "Visa", "30 EUR", "today"])
    page.set("yesterday", in: last)
    let read = try page.read()
    XCTAssertEqual(read.map(\.words), ["Got", "Visa", "30 EUR", "yesterday"])
    for (one, next) in zip(read, read.dropFirst()) {
      XCTAssertTrue(one.frame.maxY <= next.frame.minY || one.frame.maxX <= next.frame.minX, "\(one) then \(next)")
    }
    // Without the image it is one view with one name again.
    bake_native_node_remove(page.text, image)
    page.commit()
    XCTAssertEqual(try page.read().map(\.words), ["Got 30 EUR yesterday"])
    XCTAssertEqual(try page.name(page.text), "Got 30 EUR yesterday")
    page.set("Paid ", in: first)
    XCTAssertEqual(try page.name(page.text), "Paid 30 EUR yesterday")
  }

  func testANameThatGoesAwayLeavesTheText() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, attributes: ["aria-label": "Price"])
      XCTAssertEqual(try page.name(page.text), "Price", size)
      page.remove("aria-label")
      page.commit()
      XCTAssertEqual(try page.name(page.text), old, size)
      page.set(new)
      XCTAssertEqual(try page.name(page.text), new, size)
      page.root.destroy()
    }
  }

  func testHiddenDisabledAndEmptyTextsAreAsBefore() throws {
    let hidden = try Page(free, old, attributes: ["aria-hidden": "true"])
    let disabled = try Page(free, old, attributes: ["aria-disabled": "true"])
    let empty = try Page(free, "")
    defer { [hidden, disabled, empty].forEach { $0.root.destroy() } }
    for page in [hidden, disabled] { page.set(new) }
    XCTAssertTrue(try hidden.view(hidden.text).accessibilityElementsHidden)
    XCTAssertEqual(try disabled.name(disabled.text), new)
    XCTAssertTrue(try disabled.view(disabled.text).accessibilityTraits.contains(.notEnabled))
    XCTAssertEqual(try empty.view(empty.text).accessibilityLabel ?? "", "")
  }

  func testAddedLineBreaksAreNotTold() throws {
    for size in [free, fixed] {
      for style in ["; text-wrap: balance", "; word-break: break-all"] { try check(size + style, long) }
    }
  }

  func testATextWithAPressTellsItsNewText() throws {
    for size in [free, fixed] {
      let page = try Page(size, old)
      bake_native_node_set_handlers(page.text, UInt32(BAKE_HANDLER_PRESS))
      page.set(new)
      XCTAssertEqual(try page.name(page.text), new, size)
      page.root.destroy()
    }
  }

  func testATextGoesEmptyAndComesBack() throws {
    for size in [free, fixed] {
      let page = try Page(size, old)
      page.set("")
      XCTAssertEqual(try page.name(page.text) ?? "", "", "\(size), empty")
      page.set(new)
      XCTAssertEqual(try page.name(page.text), new, "\(size), back")
      page.root.destroy()
    }
  }

  /// `aria-labelledby` and `aria-errormessage` point at the text. Its new words reach both elements.
  func testAnElementNamedByTheTextTellsItsNewWords() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, attributes: ["id": "words"])
      defer { page.root.destroy() }
      let group = try page.add(0, ["role": "group", "aria-labelledby": "words"])
      let field = try page.add(5, ["aria-label": "Name", "aria-invalid": "true", "aria-errormessage": "words"])
      page.commit()
      func told() throws -> [String?] {
        page.root.host.flushPendingListUpdates()
        let input = try XCTUnwrap(page.view(field) as? BakeTextInput)
        return [try page.view(group).accessibilityLabel, input.accessibilityLabel, input.a11yError]
      }
      XCTAssertEqual(try told(), [old, "Name", old], size)
      for next in [new, long, old] {
        page.set(next)
        XCTAssertEqual(try told(), [next, "Name", next], size)
      }
    }
  }

  /// The text is the label of a field. In a fixed box both calls come from the text itself, so the field has its new name
  /// before a commit.
  func testAFieldTellsTheNewWordsOfItsLabel() throws {
    for size in [free, fixed] {
      let page = try Page(size, old, attributes: ["for": "field"])
      defer { page.root.destroy() }
      let field = try page.add(5, ["id": "field"])
      page.commit()
      func told() throws -> String? { try XCTUnwrap(page.view(field) as? BakeTextInput).accessibilityLabel }
      XCTAssertEqual(try told(), old, size)
      for next in [new, old, long] {
        bake_native_node_set_text(page.text, next, next.utf8.count)
        if size == fixed, next != long { XCTAssertEqual(try told(), next, "before a commit") }
        page.commit()
        XCTAssertEqual(try told(), next, size)
      }
    }
  }

  private let free = "width: 190px"
  private let fixed = "width: 190px; height: 20px"

  private func check(_ size: String, _ next: String) throws {
    let page = try Page(size, old)
    defer { page.root.destroy() }
    XCTAssertEqual(try page.name(page.text), old)
    page.set(next)
    XCTAssertEqual(try page.name(page.text), next, "what VoiceOver reads")
  }

  @MainActor
  private struct Page {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    let doc: OpaquePointer
    let text: OpaquePointer
    let button: OpaquePointer

    init(
      _ size: String, _ first: String?, attributes: [String: String] = [:], inButton: Bool = false,
      inGroup: Bool = false
    ) throws {
      doc = try XCTUnwrap(root.core)
      let css = "body { margin: 0 } .line { font-size: 14px; \(size) }"
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      button = try XCTUnwrap(bake_native_node_create(doc, 0))
      text = try XCTUnwrap(bake_native_node_create(doc, 1))
      let top = bake_native_doc_root(doc)
      if inButton {
        bake_native_node_set_handlers(button, UInt32(BAKE_HANDLER_PRESS))
        bake_native_node_insert(top, button, nil)
      }
      var parent = inButton ? button : top
      if inGroup {
        let group = try XCTUnwrap(bake_native_node_create(doc, 0))
        bake_native_node_set_attr(group, "role", 4, "group", 5)
        bake_native_node_insert(parent, group, nil)
        parent = group
      }
      bake_native_node_set_attr(text, "class", 5, "line", 4)
      for (key, value) in attributes {
        bake_native_node_set_attr(text, key, key.utf8.count, value, value.utf8.count)
      }
      bake_native_node_insert(parent, text, nil)
      if let first { set(first) }
    }

    func set(_ value: String, in node: OpaquePointer? = nil) {
      bake_native_node_set_text(node ?? text, value, value.utf8.count)
      commit()
    }

    func commit() { _ = bake_native_doc_commit(doc, 393, 852) }

    /// One piece of text inside the paragraph.
    func run(_ value: String) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(node, "data-bake-text", 14, "1", 1)
      bake_native_node_set_text(node, value, value.utf8.count)
      bake_native_node_insert(text, node, nil)
      return node
    }

    /// Another element at the end of the page.
    func add(_ kind: UInt32, _ attributes: [String: String]) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, kind))
      for (key, value) in attributes {
        bake_native_node_set_attr(node, key, key.utf8.count, value, value.utf8.count)
      }
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      return node
    }

    func remove(_ key: String) {
      bake_native_node_set_attr(text, key, key.utf8.count, nil, 0)
    }

    func view(_ node: OpaquePointer) throws -> UIView {
      bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    }

    /// The views with words that VoiceOver stops at, in the order of the tree.
    func read() throws -> [(words: String, frame: CGRect)] {
      root.layoutIfNeeded()
      func walk(_ view: UIView) -> [(words: String, frame: CGRect)] {
        if view.accessibilityElementsHidden { return [] }
        guard view.isAccessibilityElement else { return view.subviews.flatMap(walk) }
        guard let name = view.accessibilityLabel else { return [] }
        return [(name.trimmingCharacters(in: .whitespaces), view.convert(view.bounds, to: root))]
      }
      return walk(root)
    }

    /// VoiceOver may ask for either; both must tell the same.
    func name(_ node: OpaquePointer) throws -> String? {
      let view = try view(node)
      XCTAssertTrue(view.isAccessibilityElement)
      XCTAssertEqual(view.accessibilityAttributedLabel?.string ?? "", view.accessibilityLabel ?? "")
      return view.accessibilityLabel
    }
  }
}
#endif
