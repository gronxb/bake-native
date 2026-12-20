#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class BakeNativePaintTests: XCTestCase {
  private func add(_ name: String, to root: BakeNativeRootView, parent: OpaquePointer? = nil,
                   before: OpaquePointer? = nil, text: String? = nil) throws -> OpaquePointer {
    let doc = try XCTUnwrap(root.doc)
    let node = try XCTUnwrap(bake_native_node_create(doc, text == nil ? 0 : 1))
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    if let text { bake_native_node_set_text(node, text, text.utf8.count) }
    bake_native_node_insert(parent ?? bake_native_doc_root(doc), node, before)
    return node
  }

  private func commit(_ root: BakeNativeRootView, _ css: String) throws {
    let doc = try XCTUnwrap(root.doc)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 320, 480)
    root.host.textScale = 1
    root.host.applyEffects(doc: doc)
  }

  private func view(_ node: OpaquePointer) throws -> UIView {
    bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
  }

  private func overlay(_ node: OpaquePointer) throws -> BakeEffectsOverlayView {
    let image = try XCTUnwrap(try view(node).subviews.compactMap { $0 as? BakeEffectsOverlayView }.first)
    XCTAssertFalse(image.isHidden)
    XCTAssertFalse(image.isUserInteractionEnabled)
    return image
  }

  private func pixel(_ image: BakeEffectsOverlayView, _ x: Int, _ y: Int) throws -> [UInt8] {
    let cg = try XCTUnwrap(image.image?.cgImage)
    let data = try XCTUnwrap(cg.dataProvider?.data) as Data
    let offset = (y + Int(image.padTop)) * cg.bytesPerRow + (x + Int(image.padLeft)) * 4
    return try XCTUnwrap(offset >= 0 && offset + 4 <= data.count ? Array(data[offset..<offset + 4]) : nil)
  }

  func testBlurIncludesChildPaintAndRestoresLiveChildOnReset() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let panel = try add("panel", to: root)
    let dot = try add("dot", to: root, parent: panel)
    let css = ".panel, .dot { width:40px; height:40px } .dot { background-color:red }"
    try commit(root, css + ".panel { filter:blur(4px) }")
    let blurred = try overlay(panel)
    XCTAssertLessThan(blurred.frame.minX, 0)
    XCTAssertEqual(try view(dot).alpha, 0)
    let edge = try pixel(blurred, -1, 20)
    XCTAssertTrue((1..<128).contains(edge[3]))
    XCTAssertEqual(edge[0], edge[3])
    XCTAssertEqual(try pixel(blurred, 20, 20), [255, 0, 0, 255])
    try commit(root, css)
    XCTAssertNil(blurred.superview)
    XCTAssertEqual(try view(dot).alpha, 1)
  }

  func testGrayscalePrecedesBlueDropShadow() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let box = try add("box", to: root)
    try commit(root, """
      .box { width:40px; height:40px; background-color:red;
             filter:grayscale(1) drop-shadow(8px 0 0 blue) }
      """)
    let image = try overlay(box)
    XCTAssertEqual(try view(box).backgroundColor, .clear)
    XCTAssertEqual(try pixel(image, 20, 20), [54, 54, 54, 255])
    XCTAssertEqual(try pixel(image, 44, 20), [0, 0, 255, 255])
  }

  func testBackdropClipsToRoundedBoxAndClearsOnHideResetAndRemoval() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    root.layoutIfNeeded()
    let box = try add("glass", to: root)
    func style(_ rule: String) throws {
      try commit(root, ".glass {width:80px;height:50px;border-radius:12px;\(rule)}")
      root.host.refreshBackdropBlurs(in: root)
    }
    try style("backdrop-filter:blur(8px)")
    let glass = try view(box)
    XCTAssertEqual(bakeBackdropBlurRadius(of: glass), 8)
    let layer = try XCTUnwrap(bakeBackdropBlurLayer(of: glass, create: false))
    XCTAssertNotNil(layer.contents)
    XCTAssertEqual(layer.bounds.size, CGSize(width: 80, height: 50))
    XCTAssertEqual(layer.cornerRadius, 12)
    XCTAssertTrue(layer.masksToBounds)
    try style("backdrop-filter:blur(8px); visibility:hidden")
    XCTAssertNil(layer.superlayer)
    try style("backdrop-filter:blur(8px)")
    let shown = try XCTUnwrap(bakeBackdropBlurLayer(of: glass, create: false))
    try style("backdrop-filter:none")
    XCTAssertNil(shown.superlayer)
    XCTAssertFalse(root.host.backdropBlurViews.contains(glass))
    try style("backdrop-filter:blur(8px)")
    let restored = try XCTUnwrap(bakeBackdropBlurLayer(of: glass, create: false))
    bake_native_node_remove(bake_native_doc_root(root.doc), box)
    try commit(root, "")
    XCTAssertNil(restored.superlayer)
  }

  func testRadialAndConicGradientsAndOutlinePatterns() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let box = try add("box", to: root)
    let size = ".box { width:40px;height:40px }"
    try commit(root, size + ".box { background-image:radial-gradient(circle, red, blue) }")
    let radial = try overlay(box)
    XCTAssertGreaterThan(try pixel(radial, 20, 20)[0], 220)
    XCTAssertGreaterThan(try pixel(radial, 0, 0)[2], 220)
    try commit(root, size + ".box { background-image:conic-gradient(red, blue) }")
    let conic = try overlay(box)
    XCTAssertGreaterThan(try pixel(conic, 36, 20)[0], 150)
    XCTAssertGreaterThan(try pixel(conic, 3, 20)[2], 150)
    for style in ["solid", "dashed", "dotted"] {
      try commit(root, size + ".box { outline:2px \(style) red }")
      let outline = try overlay(box)
      let top = try (0..<40).map { try pixel(outline, $0, -1) }
      XCTAssertTrue(top.contains { $0[0] > 160 && $0[2] == 0 }, style)
      XCTAssertEqual(top.contains { $0[3] == 0 }, style != "solid", style)
    }
  }

  func testTextShadowRendersRedPixelsBeyondBlackGlyph() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let node = try add("label", to: root, text: "H")
    try commit(root, ".label {width:80px;height:40px;font-size:24px;color:black;text-shadow:24px 0 0 red}")
    let label = try XCTUnwrap(try view(node) as? BakeText)
    label.layoutIfNeeded()
    let context = try XCTUnwrap(CGContext(data: nil, width: 80, height: 40, bitsPerComponent: 8,
      bytesPerRow: 320, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.translateBy(x: 0, y: 40)
    context.scaleBy(x: 1, y: -1)
    label.layer.render(in: context)
    let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    XCTAssertTrue((0..<40).contains { y in
      (24..<50).contains { x in
        let i = (80 * y + x) * 4
        return pixels[i] > 200 && pixels[i + 1] < 25 && pixels[i + 2] < 25
      }
    })
  }

  func testEmptyInsetClipRemovesPaintAndHitsWithoutChangingLayout() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let box = try add("box", to: root)
    let css = ".box {width:40px;height:40px;background-color:red;filter:blur(2px)}"
    try commit(root, css)
    let target = try view(box)
    let image = try overlay(box)
    let point = CGPoint(x: 20, y: 20)
    XCTAssertTrue(target.hitTest(point, with: nil) === target)
    try commit(root, css + ".box {clip-path:inset(50%)}")
    XCTAssertEqual(target.bounds.width, 40)
    XCTAssertEqual(target.alpha, 0)
    XCTAssertNil(image.superview)
    XCTAssertNil(target.hitTest(point, with: nil))
  }

  func testGridPlacesEqualColumns() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let grid = try add("grid", to: root)
    let a = try add("a", to: root, parent: grid)
    let b = try add("b", to: root, parent: grid)
    try commit(root, ".grid {display:grid;width:200px;height:60px;grid-template-columns:1fr 1fr}")
    XCTAssertEqual(try view(a).frame, CGRect(x: 0, y: 0, width: 100, height: 60))
    XCTAssertEqual(try view(b).frame, CGRect(x: 100, y: 0, width: 100, height: 60))
  }

  // Exercise the host insertion contract with the boxes supplied by the generated-content pass.
  func testBeforeAndAfterBoxesSurroundContentDespiteAnExistingDecoration() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let parent = try add("row", to: root)
    let content = try add("content", to: root, parent: parent)
    let css = """
      .row {width:120px;height:40px;flex-direction:row;outline:2px dotted red}
      .content {width:80px} .before, .after {width:20px;background-color:blue}
      """
    try commit(root, css)
    let decoration = try overlay(parent)
    let before = try add("before", to: root, parent: parent, before: content)
    let after = try add("after", to: root, parent: parent)
    try commit(root, css)
    let boxes = try [before, content, after].map(view)
    XCTAssertEqual(try view(parent).subviews.filter { $0 !== decoration }, boxes)
    XCTAssertEqual(boxes.map { $0.frame.minX }, [0, 20, 100])
  }
}
#endif
