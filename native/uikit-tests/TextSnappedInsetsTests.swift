#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A text that moves by a fraction of a pixel gets new insets through `set_text_insets`.
@MainActor
final class TextSnappedInsetsTests: XCTestCase {
  private func meta(top: Float, bottom: Float) -> bake_text_meta {
    var meta = bake_text_meta()
    meta.argb = 0xFF00_0000
    meta.font_size = 14
    meta.weight = 400
    meta.line_height = 20
    meta.inset_top = top
    meta.inset_bottom = bottom
    return meta
  }

  /// `applyText` leaves out equal values, so it must compare with the insets the view has now. A view that
  /// shows another row has the insets of the row before.
  func testTextComparesWithTheInsetsTheViewReallyHas() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 20))
    let first = meta(top: 0, bottom: 0)
    label.applyText("Hello", meta: first)
    BakeHostText.applyInsets((-0.25, 0, 0.25, 0), to: label)
    XCTAssertEqual(label.contentInsets, UIEdgeInsets(top: -0.25, left: 0, bottom: 0.25, right: 0))
    label.applyText("Hello", meta: first)
    XCTAssertEqual(label.contentInsets, .zero)
    BakeHostText.applyInsets((-0.25, 0, 0.25, 0), to: label)
    label.applyText("Other", meta: meta(top: -0.25, bottom: 0.25))
    XCTAssertEqual(label.contentInsets, UIEdgeInsets(top: -0.25, left: 0, bottom: 0.25, right: 0))
    XCTAssertEqual(label.rawText, "Other")
  }

  func testInsetsBeforeATextChangeNothing() {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 120, height: 20))
    BakeHostText.applyInsets((1, 1, 1, 1), to: label)
    XCTAssertEqual(label.contentInsets, .zero)
  }
}
#endif
