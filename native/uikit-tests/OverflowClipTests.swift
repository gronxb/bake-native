#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `overflow` clips at the padding edge (CSS Overflow 3): the border belongs to the box, not to its
/// children. `clipsToBounds` cuts at the outside of the border instead.
@MainActor
final class OverflowClipTests: XCTestCase {
  private let css = """
    .clip { position: relative; width: 100px; height: 40px; overflow: hidden; background-color: rgb(255 255 255) }
    .equal { border: 4px solid rgb(0 0 255) }
    .faint { border: 4px solid rgb(0 0 255 / 0.5) }
    .unequal { border: 0 solid rgb(0 0 255); border-bottom-width: 8px }
    .fill { position: absolute; top: -10px; left: -10px; width: 200px; height: 200px; background-color: rgb(255 0 0) }
    """

  /// A clipping box with a child that covers it and its border.
  private func page(
    _ border: String, tag: UInt32 = 0, _ body: (BakeNativeRootView, UIView, UIView) throws -> Void
  ) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
    let root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func add(_ tag: UInt32, _ classes: String, to parent: OpaquePointer) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, tag))
      bake_native_node_set_attr(node, "class", 5, classes, classes.utf8.count)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let clip = try add(tag, "clip \(border)", to: XCTUnwrap(bake_native_doc_root(doc)))
    let fill = try add(0, "fill", to: clip)
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    root.layoutIfNeeded()
    let views = try [clip, fill].map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    try body(root, views[0], views[1])
  }

  private let cases: [(border: String, tag: UInt32, insets: UIEdgeInsets)] = [
    ("equal", 0, UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)),
    ("unequal", 0, UIEdgeInsets(top: 0, left: 0, bottom: 8, right: 0)),
    ("equal", 3, UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)),
  ]

  func testTheDumpCutsAtThePaddingBox() throws {
    for (border, tag, insets) in cases {
      try page(border, tag: tag) { root, clip, fill in
        let box = try XCTUnwrap(root.e2eViewSnapshot(for: clip).documentFrame)
        let shown = root.e2eViewSnapshot(for: fill)
        XCTAssertEqual(shown.innerClippedDocumentFrame, box.inset(by: insets), "\(border) on \(tag)")
      }
    }
  }

  func testATouchOnTheBorderGoesToTheClippingBox() throws {
    for (border, tag, insets) in cases {
      try page(border, tag: tag) { _, clip, fill in
        let box = clip.bounds
        let onBorder = CGPoint(x: box.midX, y: box.maxY - 1)
        XCTAssertTrue(clip.hitTest(onBorder, with: nil) === clip, "\(border) on \(tag): the border")
        let inside = CGPoint(x: box.midX, y: box.maxY - insets.bottom - 1)
        XCTAssertTrue(clip.hitTest(inside, with: nil) === fill, "\(border) on \(tag): inside it")
      }
    }
  }

  /// UIKit draws an equal border over the children, which hides the wrong clip when it is opaque.
  func testTheChildIsNotDrawnInTheBorder() throws {
    for border in ["equal", "faint", "unequal"] {
      try page(border) { _, clip, _ in
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: clip.bounds, format: format).image { _ in
          XCTAssertTrue(clip.drawHierarchy(in: clip.bounds, afterScreenUpdates: true))
        }
        let picture = try XCTUnwrap(image.cgImage)
        func pixel(_ x: Int, _ y: Int) throws -> [UInt8] {
          var rgba = [UInt8](repeating: 0, count: 4)
          let context = try XCTUnwrap(
            CGContext(
              data: &rgba, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
          )
          context.draw(picture, in: CGRect(x: -x, y: y + 1 - picture.height, width: picture.width, height: picture.height))
          return rgba
        }
        let child = try pixel(50, 20)
        XCTAssertTrue(child[0] > 200 && child[2] < 60, "\(border): the child is red, got \(child)")
        let edge = try pixel(50, 38)
        // Half of a blue border lies on the white background of the box, never on the red child.
        let blue = border == "faint" ? edge[0] > 90 && edge[1] > 90 && edge[2] > 200 : edge[0] < 60 && edge[2] > 200
        XCTAssertTrue(blue, "\(border): the border shows the child, got \(edge)")
      }
    }
  }
}
#endif
