@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest

final class BakePaintSpanTests: XCTestCase {
  func testFixedStrideAndSlotIdentityAcrossUnknownItems() throws {
    XCTAssertEqual(MemoryLayout<BakePaintItem>.stride, 64)
    XCTAssertEqual(MemoryLayout<BakePaintItem>.alignment, 4)
    XCTAssertEqual(MemoryLayout<BakePaintProperties>.stride, 20)
    var words = [UInt32](repeating: 0, count: 9 * 16 + 5)
    let tags: [UInt32] = [3, 1, 254, 2, 4, 5, 6, 7, 8]
    for (i, tag) in tags.enumerated() {
      words[i * 16] = tag
      words[i * 16 + 2] = UInt32(i)
      words[i * 16 + 3] = 9
      words[i * 16 + 8] = 77
      words[i * 16 + 9] = 2
    }
    words[8] = Float(70).bitPattern
    words[9] = Float(55).bitPattern
    words[10..<16] = [2, 2, 3, 3, 4, 4].map { Float($0).bitPattern }[...]
    words[17] = 4 // Separate edge layers
    words[24] = 0xffabcdef
    words[31] = Float(4).bitPattern
    words[49] = 0x03020100
    words[56..<64] = [0xffff0000, 0xff00ff00, 0xff0000ff, 0xff888888,
                      Float(1).bitPattern, Float(2).bitPattern, Float(3).bitPattern, Float(4).bitPattern]
    words[65] = 0xff334455
    words[72] = 0xff334455
    words[75] = Float(3).bitPattern
    words[86] = Float(100).bitPattern
    words[87] = Float(80).bitPattern
    words[88] = Float(-10).bitPattern
    words[89] = 0
    words[90] = Float(110).bitPattern
    words[91] = Float(80).bitPattern
    words[92] = 4
    words[93] = 2
    words[145..<149] = [0, 0xff0000ff, Float(1).bitPattern, 0xff00ff00]
    try words.withUnsafeBytes { bytes in
      let span = try XCTUnwrap(BakePaintSpan(bytes, count: 9))
      for (i, tag) in tags.enumerated() {
        let item = span.item(at: i)
        XCTAssertEqual(item.tag, tag)
        XCTAssertEqual(item.node_id.0, UInt32(i))
        XCTAssertEqual(item.node_id.1, 9)
        let record = UnsafeRawBufferPointer(rebasing: bytes[i * 64..<(i + 1) * 64])
        let link = BakePaintSpan(record, count: 1)?.childLink?.slot
        XCTAssertEqual(link, tag >= 6 && tag <= 8 ? (2 << 32) + 77 : nil)
      }
      XCTAssertTrue(span.isValid)
      let box = span.box()
      XCTAssertEqual(box.style.bg_argb, 0xffabcdef)
      let style = box.style
      XCTAssertEqual([style.radius_tl, style.radius_tr, style.radius_br, style.radius_bl], [70, 2, 3, 4])
      XCTAssertEqual(style.border_widths.3, 4)
      XCTAssertEqual(style.shadow.color_argb, 0xff334455)
      XCTAssertEqual(style.gradient.stop_count, 2)
      XCTAssertEqual(box.vertical?.x, 55)
      XCTAssertEqual(box.edges?.colors, SIMD4(0xffff0000, 0xff00ff00, 0xff0000ff, 0xff888888))
      XCTAssertEqual(box.edges?.widths, SIMD4(1, 2, 3, 4))
      XCTAssertEqual((0..<4).map { box.edges?.kind($0) }, [0, 1, 2, 3])
      XCTAssertEqual(box.style.shadow.radius, 3)
      XCTAssertEqual(box.style.gradient.colors.1, 0xff00ff00)
      XCTAssertEqual(box.style.gradient.stops.1, 1)
      XCTAssertEqual(try XCTUnwrap(box.gradient).start.x, -0.1, accuracy: 0.0001)
      XCTAssertEqual(try XCTUnwrap(box.gradient).end.x, 1.1, accuracy: 0.0001)
      XCTAssertNil(BakePaintSpan(bytes, count: .max))
      for size in 0..<(9 * 64) {
        XCTAssertNil(BakePaintSpan(UnsafeRawBufferPointer(rebasing: bytes.prefix(size)), count: 9))
      }
      XCTAssertEqual(BakePaintSpan(UnsafeRawBufferPointer(rebasing: bytes.dropLast(4)), count: 9)?.isValid, false)
    }
    for (offset, stops) in [(UInt32(1), UInt32(2)), (.max - 3, 2), (4, .max), (0, 1)] {
      words[92] = offset
      words[93] = stops
      words.withUnsafeBytes { XCTAssertEqual(BakePaintSpan($0, count: 9)?.isValid, false) }
    }
  }

  func testGradientEndpointsNormalizeAgainstEachBoxAxis() throws {
    var words = [UInt32](repeating: 0, count: 20)
    words[0] = 5
    words[6] = Float(100).bitPattern
    words[7] = Float(40).bitPattern
    words[13] = 2
    func points(_ endpoints: [Float]) throws -> (CGPoint, CGPoint) {
      words[8..<12] = endpoints.map(\.bitPattern)[...]
      return try words.withUnsafeBytes { try XCTUnwrap(XCTUnwrap(BakePaintSpan($0, count: 1)).box().gradient) }
    }
    let vertical = try points([50, 40, 50, 0])
    XCTAssertEqual(vertical.0, CGPoint(x: 0.5, y: 1))
    XCTAssertEqual(vertical.1, CGPoint(x: 0.5, y: 0))
    let horizontal = try points([0, 20, 100, 20])
    XCTAssertEqual(horizontal.0, CGPoint(x: 0, y: 0.5))
    XCTAssertEqual(horizontal.1, CGPoint(x: 1, y: 0.5))
  }

  func testLoneCornerIsNotLimitedToHalfTheShortSide() {
    let bounds = CGRect(x: 0, y: 0, width: 100, height: 80)
    let path = bakeRoundedRectPath(in: bounds, tl: 70, tr: 0, br: 0, bl: 0)
    XCTAssertFalse(path.contains(CGPoint(x: 40, y: 1)))
    XCTAssertTrue(path.contains(CGPoint(x: 70, y: 1)))
    var start = CGPoint.zero
    path.applyWithBlock { if $0.pointee.type == .moveToPoint { start = $0.pointee.points[0] } }
    XCTAssertEqual(start, CGPoint(x: 70, y: 0))
  }

  func testDecodedBoxNeedsNoReferenceCounting() {
    XCTAssertTrue(_isPOD(BakeBoxPaint.self), "every painted view copies it")
  }

  func testInlineBoxAndInlineTextItemsDecodeExactGeometry() throws {
    var words = [UInt32](repeating: 0, count: 3 * 16)
    // Item 0: INLINE_BOX (tag 11) with split border flag (bit 18)
    words[0] = 11
    words[1] = (255 << 8) | (0x0F << 4) | (1 << 18)
    words[4] = Float(14.5).bitPattern
    words[5] = Float(3.0).bitPattern
    words[6] = Float(37.0).bitPattern
    words[7] = Float(30.0).bitPattern
    words[8] = 0xffee_f0f4
    words[9] = 0xffff_0000
    words[10] = Float(6.0).bitPattern
    words[11] = Float(6.0).bitPattern
    words[12] = Float(6.0).bitPattern
    words[13] = Float(6.0).bitPattern
    words[14] = UInt32(64) | (UInt32(64) << 16) // top=1px, bottom=1px
    words[15] = UInt32(96) | (UInt32(32) << 16) // right=1.5px, left=0.5px
    // Item 1: INLINE_BOX_BORDER (tag 13) carrying 4 per-side colors, widths, styles
    words[16] = 13
    words[17] = 0 | (1 << 8) | (2 << 16) | (0 << 24)
    words[24] = 0xffff_0000
    words[25] = 0xff00_ff00
    words[26] = 0xff00_00ff
    words[27] = 0xffff_8800
    words[28] = Float(1.0).bitPattern
    words[29] = Float(1.5).bitPattern
    words[30] = Float(1.0).bitPattern
    words[31] = Float(0.5).bitPattern
    // Item 2: INLINE_TEXT (tag 12) with rtl (bit 16) + appendEllipsis (bit 17)
    words[32] = 12
    words[33] = 1 | (1 << 16) | (1 << 17)
    words[36] = Float(20.0).bitPattern
    words[37] = Float(6.0).bitPattern
    words[38] = Float(25.0).bitPattern
    words[39] = Float(18.0).bitPattern
    words[40] = Float(20.0).bitPattern // baseline
    words[41] = Float(14.0).bitPattern // ascent
    words[42] = Float(4.0).bitPattern  // descent
    words[45] = 2 // utf16_start
    words[46] = 5 // utf16_end
    words[47] = 0 // line
    try words.withUnsafeBytes { bytes in
      let span = try XCTUnwrap(BakePaintSpan(bytes, count: 3))
      let box = span.box()
      XCTAssertTrue(box.hasInlinePaint)
      let inline = span.inlinePaint()
      XCTAssertEqual(inline.boxes.count, 1)
      let ib = inline.boxes[0]
      XCTAssertEqual(ib.rect, CGRect(x: 14.5, y: 3.0, width: 37.0, height: 30.0))
      XCTAssertEqual(ib.bgArgb, 0xffee_f0f4)
      XCTAssertEqual(ib.borderColors, SIMD4(0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800))
      XCTAssertEqual(ib.borderWidths, SIMD4(1.0, 1.5, 1.0, 0.5))
      XCTAssertEqual(ib.borderStyles, SIMD4(0, 1, 2, 0))
      XCTAssertEqual(ib.radii, SIMD4(6.0, 6.0, 6.0, 6.0))
      XCTAssertEqual(inline.fragments.count, 1)
      let it = inline.fragments[0]
      XCTAssertEqual(it.runIndex, 1)
      XCTAssertTrue(it.rtl)
      XCTAssertTrue(it.isEllipsis)
      XCTAssertEqual(it.baseline, 20.0)
      XCTAssertEqual(it.utf16Start, 2)
      XCTAssertEqual(it.utf16End, 5)
    }
  }

  /// The core's own test writes this file, so a field that moves on one side fails there or here.
  func testInlineItemsAreReadInTheOrderTheCoreWrites() throws {
    let file = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("native/rust/crates/bake-host/fixtures/inline-paint-items.txt")
    let lines = try String(contentsOf: file, encoding: .utf8).split(separator: "\n").filter { !$0.hasPrefix("#") }
    let words = try lines.flatMap { try $0.split(separator: " ").map { try XCTUnwrap(UInt32($0, radix: 16)) } }
    XCTAssertEqual(words.count, 8 * 16)
    let inline = try words.withUnsafeBytes { try XCTUnwrap(BakePaintSpan($0, count: 8)).inlinePaint() }
    XCTAssertEqual(inline.boxes, [
      BakeInlineBoxPaint(
        rect: CGRect(x: 14.5, y: 3.25, width: 37, height: 30.5),
        bgArgb: 0xffee_f0f4,
        borderColors: SIMD4(0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800),
        borderWidths: SIMD4(1, 1.5, 2, 0.5),
        borderStyles: SIMD4(1, 2, 0, 1),
        radii: SIMD4(6, 7, 8, 9),
        opacity: Float(51) / 255,
        backgroundClip: 1,
        borderIsRing: true
      ),
      BakeInlineBoxPaint(
        rect: CGRect(x: 60, y: 5, width: 48, height: 22),
        bgArgb: 0x8011_2233,
        borderColors: SIMD4(repeating: 0xff44_5566),
        borderWidths: SIMD4(3, 4, 5, 6),
        borderStyles: SIMD4(repeating: 2),
        radii: SIMD4(1, 2, 3, 4),
        opacity: 1,
        backgroundClip: 0,
        borderIsRing: false
      ),
      BakeInlineBoxPaint(
        rect: CGRect(x: 70, y: 8, width: 48, height: 40),
        bgArgb: 0xffff_ff00,
        borderColors: SIMD4(0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800),
        borderWidths: SIMD4(1, 1.5, 2, 0.5),
        borderStyles: SIMD4(repeating: 0),
        radii: SIMD4(6, 7, 8, 9),
        opacity: 1,
        backgroundClip: 0,
        borderIsRing: false,
        joins: SIMD8(1.0382025, 2.076405, 2.0245502, 1.3497001,
                     1.5684884, 2.091318, 0.94718945, 3.7887578)
      ),
    ])
    XCTAssertEqual(inline.fragments, [
      BakeInlineTextFragment(
        rect: CGRect(x: 20, y: 6, width: 25, height: 18), runIndex: 3, rtl: true, isEllipsis: false,
        baseline: 19, ascent: 14, descent: 4, utf16Start: 1, utf16End: 5, line: 7
      ),
      BakeInlineTextFragment(
        rect: CGRect(x: 45, y: 30, width: 16, height: 24), runIndex: 4, rtl: false, isEllipsis: true,
        baseline: 43, ascent: 13, descent: 3, utf16Start: 6, utf16End: 11, line: 8
      ),
    ])
  }
}

#if canImport(UIKit)
import UIKit

@MainActor
final class BakeNativePaintTests: XCTestCase {
  private func add(_ name: String, to root: BakeNativeRootView, parent: OpaquePointer? = nil,
                   before: OpaquePointer? = nil, text: String? = nil) throws -> OpaquePointer {
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, text == nil ? 0 : 1))
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    if let text { bake_native_node_set_text(node, text, text.utf8.count) }
    bake_native_node_insert(parent ?? bake_native_doc_root(doc), node, before)
    return node
  }

  private func commit(_ root: BakeNativeRootView, _ css: String) throws {
    let doc = try XCTUnwrap(root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, 320, 480)
    root.host.textScale = 1
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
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

  func testBakeTextRoundedPillKeepsDescendersUnclipped() throws {
    try checkRoundedPillKeepsDescenders("font-family:system-ui")
  }

  /// Without `font-family` the font is Times, which is always drawn in a view of its own.
  func testBakeTextRoundedPillKeepsDescendersUnclippedInTimes() throws {
    try checkRoundedPillKeepsDescenders("")
  }

  private func checkRoundedPillKeepsDescenders(_ family: String) throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let node = try add("pill", to: root, text: "gamma")
    try commit(root, """
      .pill {\(family);width:72px;height:20px;font-size:16px;line-height:20px;
             border-radius:999px;background-color:#e5e5ea;overflow:visible}
      """)
    let label = try XCTUnwrap(try view(node) as? BakeText)
    label.layoutIfNeeded()
    XCTAssertFalse(label.clipsToBounds)
    XCTAssertEqual(label.layer.cornerRadius, 10, accuracy: 0.01)
    XCTAssertNotNil(label.layer.backgroundColor)
    XCTAssertEqual(label.backgroundColor, .clear)
    XCTAssertTrue(
      label.subviews.contains { $0.frame.maxY > label.bounds.height },
      "Expected overflow text overlay to extend below bounds for hanging descenders"
    )
  }

  func testReinsertingMenuFollowsCoreOrderWithoutChangingLayerDepth() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let menu = try add("menu", to: root)
    let row = try add("row", to: root, text: "Row")
    for positioned in [true, false, true] {
      let position = positioned ? "absolute" : "static"
      try commit(root, ".menu {width:80px;height:30px;position:\(position)} .row {width:80px;height:30px}")
      let overlay = try view(menu)
      let text = try view(row)
      let children = try XCTUnwrap(overlay.superview).subviews
      let menuIndex = try XCTUnwrap(children.firstIndex(of: overlay))
      let rowIndex = try XCTUnwrap(children.firstIndex(of: text))
      XCTAssertEqual(menuIndex > rowIndex, positioned)
      XCTAssertEqual(overlay.layer.zPosition, text.layer.zPosition)
    }
  }

  func testBakedFirstFrameHitsInCorePaintOrderBeforeHydration() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    root.holdHydration = true
    let bundle = Data("throw new Error('unexpected hydration')".utf8)
    let size: [(UInt16, UInt8, Double)] = [(3, 0, 200), (4, 0, 100)]
    let absolute = size + [(34, 0, 1), (35, 0, 0), (38, 0, 0)]
    let baked = UIKitBakedFixture.encodeBaked(roots: [
      .init(kind: 0, styles: absolute),
      .init(kind: 0, styles: size),
      .init(kind: 0, styles: absolute + [(39, 0, -1)])
    ], bundleBytes: bundle, w: 320, h: 480)
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)
    XCTAssertTrue(root.isSnapshotHeld)

    let doc = try XCTUnwrap(root.core)
    let positioned = try XCTUnwrap(bake_native_node_first_child(bake_native_doc_root(doc)))
    let flow = try XCTUnwrap(bake_native_node_next_sibling(positioned))
    let negative = try XCTUnwrap(bake_native_node_next_sibling(flow))
    // Appendix E paints positioned auto above later normal flow at the same layer depth.
    let front = try view(positioned)
    XCTAssertEqual(front.layer.zPosition, try view(flow).layer.zPosition)
    XCTAssertEqual(root.pageContentView.subviews, [try view(negative), try view(flow), front])
    XCTAssertEqual(bake_native_doc_hit_test(doc, 50, 20), positioned)
    XCTAssertTrue(root.hitTest(CGPoint(x: 50, y: 20), with: nil) === front)
  }

  func testCorePaintOrderExposesPopoverOutsideRaisedEmptyAnchor() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let anchor = try add("anchor", to: root)
    let pop = try add("pop", to: root, parent: anchor)
    let card = try add("card", to: root)
    let next = try add("card", to: root)
    try commit(root, """
      .anchor {position:relative;z-index:1;height:0;width:200px}
      .pop {position:absolute;top:8px;left:0;width:120px;height:32px}
      .card {position:relative;width:200px;height:60px;transform:translateZ(0)}
      """)
    let raised = try view(anchor)
    let popover = try view(pop)
    let page = try XCTUnwrap(raised.superview)
    XCTAssertEqual(raised.bounds.height, 0)
    XCTAssertEqual(page.subviews, [try view(card), try view(next), raised])
    XCTAssertEqual(raised.layer.zPosition, 1)
    XCTAssertEqual(bake_native_doc_hit_test(root.core, 50, 20), pop)
    XCTAssertTrue(page.hitTest(CGPoint(x: 50, y: 20), with: nil) === popover)
    XCTAssertEqual(page.accessibilityElements as? [UIView], [popover, try view(card), try view(next)])
  }

  func testCorePaintOrderTracksOverlappingPanesAcrossCommits() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let primary = try add("primary", to: root)
    let secondary = try add("secondary", to: root)
    for z in [1, 0, -1, 1] {
      try commit(root, """
        .primary, .secondary {position:absolute;top:0;left:0;width:200px;height:100px}
        .primary {z-index:\(z)}
        """)
      let editor = try view(primary)
      let preview = try view(secondary)
      let page = try XCTUnwrap(editor.superview)
      let order = z == 1 ? [preview, editor] : [editor, preview]
      XCTAssertEqual(page.subviews, order)
      XCTAssertEqual(editor.layer.zPosition, CGFloat(z))
      let coreHit = try XCTUnwrap(bake_native_doc_hit_test(root.core, 50, 20))
      XCTAssertEqual(try view(coreHit), order.last)
      XCTAssertTrue(page.hitTest(CGPoint(x: 50, y: 20), with: nil) === order.last)
    }
  }

  func testFixedScrimKeepsCoreOrderWhenMiddleSiblingAppearsAndMoves() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 520))
    let owner = UIViewController()
    // The root is the whole page below a 40 pt bar, so its scrim dims the bar too.
    owner.additionalSafeAreaInsets.top = 40
    window.rootViewController = owner
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 320, height: 480))
    // Match the 320×480 core viewport regardless of the simulator's top inset.
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    defer { root.destroy(); window.isHidden = true }
    let scrim = try add("scrim", to: root)
    let high = try add("high", to: root)
    let low = try add("low", to: root)
    let css = """
      .scrim {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}
      .high, .low, .middle {position:fixed;top:0;left:0;width:160px;height:80px}
      .high {z-index:3}
      .low {z-index:1}
      """
    try commit(root, css)
    root.syncFixedScrimTopBand()
    let container = try XCTUnwrap(root.fixedOverlayContainer)
    let backdrop = try view(scrim), back = try view(low), front = try view(high)
    XCTAssertEqual(container.subviews, [backdrop, back, front])

    let middle = try add("middle", to: root)
    for z in [2, 4] {
      try commit(root, css + ".middle {z-index:\(z)}")
      root.syncFixedScrimTopBand()
      let added = try view(middle)
      XCTAssertEqual(root.host.fixedViewCount, 4)
      let order = z == 2 ? [backdrop, back, added, front] : [backdrop, back, front, added]
      XCTAssertEqual(container.subviews, order)
      for sibling in order.dropFirst() {
        XCTAssertEqual(sibling.frame, CGRect(x: 0, y: 40, width: 160, height: 80))
      }
      XCTAssertTrue(container.hitTest(CGPoint(x: 50, y: 60), with: nil) === order.last)
    }
    front.isHidden = true
    root.syncFixedScrimTopBand()
    XCTAssertEqual(container.subviews, [backdrop, back, try view(middle)])
    front.isHidden = false
    root.syncFixedScrimTopBand()
    let expected = [backdrop, back, front, try view(middle)]
    XCTAssertEqual(container.subviews, expected)
    root.teardownFixedOverlay()
    XCTAssertEqual(root.pageContentView.subviews, expected)
  }

  func testFixedSiblingMovesBehindTheScrimAndInFrontAgain() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 520))
    let owner = UIViewController()
    // The root is the whole page below a 40 pt bar, so its scrim is hoisted.
    owner.additionalSafeAreaInsets.top = 40
    window.rootViewController = owner
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 40, width: 320, height: 480))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    defer { root.destroy(); window.isHidden = true }
    let scrim = try add("scrim", to: root)
    let still = try add("still", to: root)
    let moving = try add("moving", to: root)
    for z in [3, -1, 1, 3] {
      try commit(root, """
        .scrim {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}
        .still, .moving {position:fixed;top:0;left:0;width:160px;height:80px}
        .still {z-index:2}
        .moving {z-index:\(z)}
        """)
      root.syncFixedScrimTopBand()
      let container = try XCTUnwrap(root.fixedOverlayContainer)
      let backdrop = try view(scrim), kept = try view(still), moved = try view(moving)
      let order = z == 3 ? [backdrop, kept, moved] : z == 1 ? [backdrop, moved, kept] : [backdrop, kept]
      XCTAssertEqual(container.subviews, order)
      XCTAssertEqual(moved.superview === root.pageContentView, z == -1)
    }
    root.teardownFixedOverlay()
    XCTAssertEqual(root.pageContentView.subviews, [try view(scrim), try view(still), try view(moving)])
  }

  func testPaintOrderDoesNotSwapCustomContainerSlots() throws {
    final class Panes: UIView, BakeNativeChildContainer {
      var onCustomEvent: (@MainActor (String, String?) -> Void)?
      let slots = [UIView(), UIView()]
      func applyCustomPayload(_ payload: String) {}
      func contentView(forChildAt index: Int) -> UIView { slots[index] }
    }

    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let panes = Panes(frame: root.bounds)
    for slot in panes.slots.reversed() {
      slot.frame = panes.bounds
      panes.addSubview(slot)
    }
    BakeNativeCustomViewRegistry.shared.register(typeId: 4210) { panes }
    defer {
      root.destroy()
      BakeNativeCustomViewRegistry.shared.unregister(typeId: 4210)
    }
    let doc = try XCTUnwrap(root.core)
    let bytes = UIKitBakedFixture.encodeBaked(roots: [.init(kind: 12, customTypeId: 4210)],
      bundleBytes: Data(), w: 320, h: 480)
    bytes.withUnsafeBytes { buffer in
      XCTAssertEqual(bake_native_doc_load_baked(doc, buffer.bindMemory(to: UInt8.self).baseAddress, buffer.count), 0)
    }
    let parent = try XCTUnwrap(bake_native_node_first_child(bake_native_doc_root(doc)))
    bake_native_node_set_attr(parent, "class", 5, "panes", 5)
    let primary = try add("editor", to: root, parent: parent)
    let secondary = try add("preview", to: root, parent: parent)
    try commit(root, """
      .panes {position:relative;width:200px;height:100px}
      .editor, .preview {position:absolute;top:0;left:0;width:200px;height:100px}
      .editor {z-index:1}
      """)
    XCTAssertEqual(panes.slots[0].subviews, [try view(primary)])
    XCTAssertEqual(panes.slots[1].subviews, [try view(secondary)])
    XCTAssertEqual(panes.hitTest(CGPoint(x: 50, y: 20), with: nil), try view(primary))
  }

  func testPropertyOnlyPaintUpdatesLayerDepthWithoutReplacingBox() throws {
    let services = BakeUIKitHost()
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    let editor = BakeView(frame: parent.bounds)
    let preview = BakeView(frame: parent.bounds)
    parent.addSubview(preview)
    parent.addSubview(editor)
    var item = BakePaintItem()
    item.tag = 1
    item.payload.0 = 0xff112233
    var p = BakePaintProperties()
    p.opacity = 1
    try withUnsafeBytes(of: item) { bytes in
      let full = try XCTUnwrap(BakePaintSpan(bytes, count: 1))
      services.nativeHost.applyPaint(full, to: editor, properties: p, index: 0)
      let empty = try XCTUnwrap(BakePaintSpan(UnsafeRawBufferPointer(rebasing: bytes.prefix(0)), count: 0))
      p.z_index = 1
      services.nativeHost.applyPaint(empty, to: editor, properties: p, index: 0)
    }
    XCTAssertEqual(editor.backgroundColor, bakeColor(0xff112233))
    XCTAssertEqual(editor.layer.zPosition, 1)
    XCTAssertEqual(parent.subviews, [preview, editor])
    XCTAssertTrue(parent.hitTest(CGPoint(x: 50, y: 20), with: nil) === editor)
  }

  func testInvalidGradientCannotPartiallyReplaceRetainedLayers() throws {
    let services = BakeUIKitHost()
    let host = services.nativeHost
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 100, height: 80))
    var p = BakePaintProperties()
    p.opacity = 1
    var words = [UInt32](repeating: 0, count: 4 * 16 + 4)
    words[0] = 1
    words[1] = 4
    words[15] = Float(8).bitPattern
    words[8] = 0xff112233
    words[16] = 254
    words[32] = 2
    words[33] = 0x03020100
    words[40..<48] = [0xffff0000, 0xff00ff00, 0xff0000ff, 0xffffffff,
                      Float(2).bitPattern, Float(4).bitPattern, Float(6).bitPattern, Float(8).bitPattern]
    words[48] = 5
    words[54] = Float(100).bitPattern
    words[55] = Float(80).bitPattern
    words[58] = Float(100).bitPattern
    words[59] = Float(80).bitPattern
    words[61] = 2
    words[64..<68] = [0, 0xff000000, Float(1).bitPattern, 0xffffffff]
    func apply(_ length: Int) {
      words.withUnsafeBytes { bytes in
        host.makeVTable().apply_paint?(Unmanaged.passUnretained(host).toOpaque(),
          Unmanaged.passUnretained(view).toOpaque(), &p, bytes.baseAddress?.assumingMemoryBound(to: BakePaintItem.self),
          4, length, 0)
      }
    }
    apply(272)
    let gradient = try XCTUnwrap(view.layer.sublayers?.compactMap { $0 as? CAGradientLayer }.first)
    let layers = try XCTUnwrap(bakeAuxState(for: view, create: false)?.edgeLayers)
    XCTAssertEqual(gradient.endPoint, CGPoint(x: 1, y: 1))
    XCTAssertEqual(layers.count, 4)
    XCTAssertEqual(layers[0].fillColor, bakeColor(0xffff0000).cgColor)
    XCTAssertEqual(layers[1].lineWidth, 4)
    XCTAssertEqual(layers[2].lineCap, .round)
    XCTAssertTrue(layers[3].isHidden)
    words[8] = 0xff445566
    words[65] = 0xffff0000
    for length in [252, 268] {
      p.opacity = 0.2
      apply(length)
      XCTAssertEqual(view.alpha, 1)
      XCTAssertEqual(view.backgroundColor, bakeColor(0xff112233))
    }
    apply(272)
    XCTAssertEqual(view.backgroundColor, bakeColor(0xff445566))
    XCTAssertTrue(gradient.superlayer === view.layer)
    XCTAssertEqual((gradient.colors as? [CGColor])?.first, bakeColor(0xffff0000).cgColor)
    XCTAssertTrue(layers[0] === bakeAuxState(for: view, create: false)?.edgeLayers?.first)
  }

  func testCoreCornerMaskAndFlatSlotKeepCoordinatesHitsAndFocus() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    window.makeKeyAndVisible()
    defer { window.isHidden = true; root.destroy() }
    let parent = try add("panel", to: root)
    let child = try add("target", to: root, parent: parent)
    bake_native_node_set_attr(child, "aria-label", 10, "Target", 6)
    bake_native_node_set_handlers(child, UInt32(BAKE_HANDLER_PRESS))
    let css = """
      .panel {width:100px;height:80px;border-top-left-radius:70px;background-color:red}
      .target {width:30px;height:20px;margin-left:50px;margin-top:40px}
      """
    try commit(root, css)
    let panel = try XCTUnwrap(try view(parent) as? BakeView)
    let target = try view(child)
    let slot = bake_native_node_view(parent)
    XCTAssertTrue(panel.flatPaint)
    XCTAssertFalse(panel.layer.allowsGroupOpacity)
    let path = try XCTUnwrap((panel.layer.mask as? CAShapeLayer)?.path)
    XCTAssertFalse(path.contains(CGPoint(x: 40, y: 1)))
    XCTAssertTrue(path.contains(CGPoint(x: 70, y: 1)))
    let context = try XCTUnwrap(CGContext(data: nil, width: 100, height: 80, bitsPerComponent: 8,
      bytesPerRow: 400, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.translateBy(x: 0, y: 80)
    context.scaleBy(x: 1, y: -1)
    panel.layer.render(in: context)
    let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    XCTAssertEqual(pixels[400 + 40 * 4 + 3], 0)
    XCTAssertEqual(pixels[400 + 70 * 4 + 3], 255)
    let field = UITextField(frame: .zero)
    target.addSubview(field)
    XCTAssertTrue(field.becomeFirstResponder())
    for clip in [true, false] {
      try commit(root, css + (clip ? ".panel { overflow:hidden }" : ""))
      XCTAssertEqual(panel.flatPaint, !clip)
      XCTAssertEqual(panel.clipsToBounds, clip)
      XCTAssertEqual(bake_native_node_view(parent), slot)
      XCTAssertTrue(try view(child) === target)
      XCTAssertEqual(target.accessibilityLabel, "Target")
      XCTAssertEqual(target.convert(.zero as CGPoint, to: panel), CGPoint(x: 50, y: 40))
      XCTAssertTrue(panel.hitTest(CGPoint(x: 60, y: 50), with: nil) === target)
      XCTAssertTrue(field.isFirstResponder)
    }
  }

  private static var recordings = 0

  func testDirectWritesNeverRecordOrLayout() throws {
    let services = BakeUIKitHost()
    let root = BakeView()
    var table = services.nativeHost.makeVTable()
    defer { withExtendedLifetime(services) {} }
    Self.recordings = 0
    table.apply_paint = { ctx, view, props, items, count, bytes, index in
      if props != nil && count > 0 {
        MainActor.assumeIsolated { BakeNativePaintTests.recordings += 1 }
      }
      let owner = Unmanaged<BakeNativeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
      let apply = MainActor.assumeIsolated { owner.makeVTable().apply_paint }
      apply?(ctx, view, props, items, count, bytes, index)
    }
    let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(root).toOpaque()))
    defer { bake_native_doc_free(doc) }
    let node = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    _ = bake_native_doc_commit(doc, 320, 480)
    let box = try XCTUnwrap(try view(node) as? BakeView)
    XCTAssertGreaterThan(Self.recordings, 0)
    Self.recordings = 0
    for value: Float in [0.4, 1, 0.7] {
      var transform = BakeTransform2D(a: 2, b: 0, c: 0, d: 2, tx: value * 10, ty: 0)
      bake_native_node_set_transform_direct(doc, node, &transform, 50, 50)
      bake_native_node_set_opacity_direct(doc, node, value)
      XCTAssertEqual(bake_native_doc_commit(doc, 320, 480).layout_ms, 0)
      XCTAssertEqual(box.layer.opacity, value)
      XCTAssertEqual(box.layer.transform.m41, CGFloat(transform.tx))
      XCTAssertFalse(box.flatPaint)
      XCTAssertEqual(Self.recordings, 0)
    }
  }

  // No host draws a `filter`. The build refuses one that would, so it can only come at run time.
  func testAFilterDrawsNothingAndLeavesTheChildrenLive() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let panel = try add("panel", to: root)
    let dot = try add("dot", to: root, parent: panel)
    let css = ".panel, .dot { width:40px; height:40px; background-color:red }"
    for value in ["blur(4px)", "grayscale(1) drop-shadow(8px 0 0 blue)", "blur(0)", "none"] {
      try commit(root, css + ".panel { filter:\(value) }")
      XCTAssertFalse(try view(panel).subviews.contains { $0 is BakeEffectsOverlayView }, value)
      XCTAssertEqual(try view(dot).alpha, 1, value)
    }
  }

  func testBackdropSurvivesSizeOnlyPaint() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let box = try add("glass", to: root)
    for width in [80, 120] {
      try commit(root, ".glass {width:\(width)px;height:50px;backdrop-filter:blur(8px)}")
      XCTAssertEqual(bakeBackdropBlurRadius(of: try view(box)), 8)
    }
  }

  /// A movement inside the only glass leaves its picture alone. One behind it brings a new one, in the last frame too.
  func testAMotionFrameDrawsAGlassAgainOnlyForWhatItShows() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    root.layoutIfNeeded()
    let behind = try add("behind", to: root)
    let menu = try add("menu", to: root)
    let glass = try add("glass", to: root, parent: menu)
    _ = try add("inside", to: root, parent: glass)
    let css = ".behind, .glass {position:absolute;width:80px;height:50px} .behind {background-color:red} .glass {backdrop-filter:blur(4px)}"
      + ".inside {width:10px;height:10px} .menu, .behind, .inside {transition:opacity 100ms linear}"
    func picture() throws -> CGImage? {
      guard let contents = bakeBackdropBlurLayer(of: try view(glass), create: false)?.contents else { return nil }
      return (contents as! CGImage)
    }
    var now = 0.0
    /// For each frame of a movement: whether the glass has a new picture.
    func frames(_ rule: String) throws -> [Bool] {
      try commit(root, css + rule)
      root.host.refreshBackdropBlurs(in: root)
      now += 1000
      return try [0.0, 50, 100, 150].map { step in
        let before = try picture()
        root.handleMotionTick(nowMs: now + step)
        return try picture() !== before
      }
    }
    _ = try frames("")
    XCTAssertEqual(try frames(".inside {opacity:0.5}"), [false, false, false, false])
    XCTAssertEqual(try frames(".behind {opacity:0.5}"), [true, true, true, false])
    _ = try frames(".menu {opacity:0}")
    try commit(root, css + ".menu {opacity:0} ")
    XCTAssertNil(try picture(), "a closed menu has no glass")
    XCTAssertEqual(try frames(""), [false, true, true, false])
    XCTAssertNotNil(try picture())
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
    bake_native_node_remove(bake_native_doc_root(root.core), box)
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
    let css = ".box {width:40px;height:40px;background-color:red;outline:2px dotted blue}"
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
