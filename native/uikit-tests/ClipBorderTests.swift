#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// How iOS draws the border of a box that clips its children at the padding edge.
@MainActor
final class ClipBorderTests: XCTestCase {
  private let css = """
    .clip { position: relative; width: 100px; height: 100px; overflow: hidden; background-color: rgb(255 255 255) }
    .equal { border: 4px solid rgb(0 0 255) }
    .faint { border: 4px solid rgb(0 0 255 / 0.5) }
    .bottom { border: 0 solid rgb(0 0 255); border-bottom-width: 8px }
    .uneven { border: 4px solid rgb(0 0 255); border-bottom-width: 8px }
    .faintbottom { border: 0 solid rgb(0 0 255 / 0.5); border-bottom-width: 8px }
    .sides { border: 4px solid rgb(0 0 255); border-top-color: rgb(0 255 0) }
    .faintuneven { border: 4px solid rgb(0 0 255 / 0.5); border-bottom-width: 8px }
    .faintsides { border: 4px solid rgb(0 0 255 / 0.5); border-top-color: rgb(0 255 0 / 0.5) }
    .dashed { border-style: dashed }
    .dotted { border-style: dotted }
    .round { border-radius: 20px }
    .faded { opacity: 0.5 }
    .fill { position: absolute; top: -10px; left: -10px; width: 200px; height: 400px; background-color: rgb(255 0 0) }
    .top { z-index: 2147483647 }
    """
  private let borders = ["equal", "faint", "bottom", "uneven", "faintbottom", "sides"]
  private let scroller: UInt32 = 3

  private struct Page {
    let root: BakeNativeRootView
    let doc: OpaquePointer
    let node: OpaquePointer
    let clip: UIView
    let fill: UIView

    @MainActor
    func add(_ classes: String, before: OpaquePointer? = nil) throws -> (OpaquePointer, UIView) {
      let child = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_set_attr(child, "class", 5, classes, classes.utf8.count)
      bake_native_node_insert(node, child, before)
      commit()
      return (child, bakeMountedView(try XCTUnwrap(bake_native_node_view(child))))
    }

    @MainActor
    func setClass(_ classes: String) {
      bake_native_node_set_attr(node, "class", 5, classes, classes.utf8.count)
      commit()
    }

    @MainActor
    func commit() {
      bake_native_doc_commit_current(doc, nil)
      root.layoutIfNeeded()
    }

    @MainActor var backdrop: BakeClipBackdrop? { clip.bakeClipBackdrop }
  }

  /// A clipping box with a child that covers it and its border.
  private func page(_ classes: String, tag: UInt32 = 0, child: String = "fill", _ body: (Page) throws -> Void) throws {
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
    let clip = try add(tag, "clip \(classes)", to: XCTUnwrap(bake_native_doc_root(doc)))
    let fill = try add(0, child, to: clip)
    bake_native_doc_set_viewport(doc, 300, 400)
    bake_native_doc_commit_current(doc, nil)
    root.layoutIfNeeded()
    let views = try [clip, fill].map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    try body(Page(root: root, doc: doc, node: clip, clip: views[0], fill: views[1]))
  }

  /// `render(in:)` draws the layers in the order they were added, the screen in the order of `zPosition`.
  private func drawAsOnScreen(_ layer: CALayer, in context: CGContext) {
    var changed: [(CALayer, [CALayer])] = []
    func order(_ layer: CALayer) {
      let added = layer.sublayers ?? []
      added.forEach(order)
      let shown = added.enumerated().sorted { ($0.element.zPosition, $0.offset) < ($1.element.zPosition, $1.offset) }
      guard shown.map(\.offset) != Array(added.indices) else { return }
      changed.append((layer, added))
      layer.sublayers = shown.map(\.element)
    }
    order(layer)
    layer.render(in: context)
    for (layer, added) in changed { layer.sublayers = added }
  }

  /// The red, green and blue of points of the clipping box, as the page shows them.
  private func colors(_ page: Page, at points: [CGPoint]) throws -> [[Int]] {
    let root = page.root
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(bounds: root.bounds, format: format).image { context in
      drawAsOnScreen(root.layer, in: context.cgContext)
    }
    let picture = try XCTUnwrap(image.cgImage)
    let box = page.clip.convert(page.clip.bounds, to: root)
    return try points.map { point in
      let (x, y) = (Int(box.minX + point.x), Int(box.minY + point.y))
      var rgba = [UInt8](repeating: 0, count: 4)
      let context = try XCTUnwrap(
        CGContext(
          data: &rgba, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
      )
      context.draw(picture, in: CGRect(x: -x, y: y + 1 - picture.height, width: picture.width, height: picture.height))
      return rgba.prefix(3).map(Int.init)
    }
  }

  private func assertBorder(_ page: Page, _ border: String, at points: [CGPoint], _ what: String) throws {
    for (point, c) in zip(points, try colors(page, at: points)) {
      // Half of a blue border lies on the white background of the box, never on the red child.
      let right = border.hasPrefix("faint")
        ? (90...165).contains(c[0]) && (90...165).contains(c[1]) && c[2] > 200 : c[0] < 60 && c[2] > 200
      XCTAssertTrue(right, "\(border), \(what): the border at \(point) is \(c)")
    }
  }

  private func assertChild(_ page: Page, _ what: String) throws {
    let c = try colors(page, at: [CGPoint(x: 50, y: 50)])[0]
    XCTAssertTrue(c[0] > 200 && c[2] < 60, "\(what): the child is red, got \(c)")
  }

  private let bottom = [CGPoint(x: 50, y: 98)]

  func testTheChildIsNotDrawnInTheBorder() throws {
    for border in borders {
      for tag in [0, scroller] {
        try page(border, tag: tag) { page in
          try assertChild(page, "\(border) on \(tag)")
          try assertBorder(page, border, at: bottom, "on \(tag)")
        }
      }
    }
  }

  /// The inner corner has the outer radius less the border on each side: 20 by 12 here, so the border
  /// goes on up the left side.
  func testTheChildIsCutAtTheRoundedInnerEdge() throws {
    for border in ["bottom", "uneven", "faintbottom"] {
      try page("\(border) round") { page in
        try assertChild(page, border)
        try assertBorder(page, border, at: bottom + [CGPoint(x: 2, y: 87)], "round")
      }
    }
  }

  func testTheBorderStaysWhileTheContentScrolls() throws {
    for border in borders {
      try page(border, tag: scroller) { page in
        let scroll = try XCTUnwrap(page.clip as? UIScrollView)
        scroll.contentSize = CGSize(width: 100, height: 390)
        for y in [CGFloat(30), 70, 0] {
          scroll.contentOffset.y = y
          scroll.layoutIfNeeded()
          try assertChild(page, "\(border) scrolled by \(y)")
          try assertBorder(page, border, at: bottom, "scrolled by \(y)")
          guard let backdrop = page.backdrop else { continue }
          XCTAssertEqual(backdrop.layer.frame, scroll.frame, "\(border): the backdrop does not scroll")
          let insets = bakeClipInsets(of: scroll)
          XCTAssertEqual(backdrop.mask.frame, scroll.bounds.inset(by: insets), "\(border): the mask does not scroll")
        }
      }
    }
  }

  private func masksAndDecorations(_ page: Page) -> [Int] {
    let clip = page.clip
    let own = clip.layer.sublayers ?? []
    let children = Set(clip.subviews.filter { !$0.bakeIsDecoration }.map { ObjectIdentifier($0.layer) })
    let siblings = clip.superview?.layer.sublayers ?? []
    let views = Set((clip.superview?.subviews ?? []).map { ObjectIdentifier($0.layer) })
    return [
      clip.layer.mask == nil ? 0 : 1,
      own.filter { !children.contains(ObjectIdentifier($0)) }.count,
      siblings.filter { !views.contains(ObjectIdentifier($0)) }.count,
    ]
  }

  func testOnlyASeeThroughBorderCostsAMaskAndALayer() throws {
    // Masks of the view, layers in it that are no children, layers behind it.
    for (border, counts) in [
      ("equal", [0, 0, 0]), ("bottom", [0, 1, 0]), ("uneven", [0, 1, 0]), ("sides", [0, 4, 0]),
      ("faint", [1, 0, 1]), ("faintbottom", [1, 0, 1]),
    ] {
      try page(border) { page in
        XCTAssertEqual(masksAndDecorations(page), counts, border)
        let before = (page.clip.layer.mask, page.backdrop?.layer, page.backdrop?.mask.path)
        // Another child does not touch the border.
        _ = try page.add("fill")
        XCTAssertEqual(masksAndDecorations(page), counts, "\(border), one more child")
        XCTAssertTrue(page.clip.layer.mask === before.0 && page.backdrop?.layer === before.1, border)
        XCTAssertTrue(page.backdrop?.mask.path === before.2, "\(border): the same mask path")
      }
    }
  }

  func testTheBorderStaysAboveChildrenThatComeAndMove() throws {
    for border in ["bottom", "uneven", "sides"] {
      try page(border) { page in
        @MainActor func assertAbove(_ what: String) throws {
          let layers = page.clip.layer.sublayers ?? []
          let children = Set(page.clip.subviews.filter { !$0.bakeIsDecoration }.map { ObjectIdentifier($0.layer) })
          let highest = try XCTUnwrap(layers.filter { children.contains(ObjectIdentifier($0)) }.map(\.zPosition).max())
          for layer in layers where !children.contains(ObjectIdentifier(layer)) {
            XCTAssertGreaterThan(layer.zPosition, highest, "\(border), \(what)")
          }
          try assertBorder(page, border, at: bottom, what)
        }
        let (late, _) = try page.add("fill top")
        try assertAbove("a new child")
        let (first, _) = try page.add("fill", before: late)
        try assertAbove("a child before it")
        bake_native_node_insert(page.node, first, nil)
        page.commit()
        try assertAbove("moved to the end")
        bake_native_node_remove(page.node, late)
        page.commit()
        try assertAbove("one gone")
      }
    }
  }

  func testTheBorderOfAListStaysAboveARecycledRow() throws {
    let list = BakeCollectionList()
    list.frame = CGRect(x: 0, y: 0, width: 100, height: 200)
    for _ in 0..<6 { list.registerSlot(UIView(), at: -1) }
    var visual = bake_applied_visual()
    visual.opacity = 1
    visual.overflow_clip = 1
    visual.border_argb = 0xFF00_00FF
    visual.border_width = 8
    visual.border_widths = (0, 0, 8, 0)
    visual.border_style = 4 << 4
    list.applyVisual(visual)
    list.setListConfig(itemCount: 40, itemHeight: 50, horizontal: false, flags: [])
    for y in [CGFloat(0), 700, 1200] {
      list.contentOffset.y = y
      list.layoutIfNeeded()
      let ring = try XCTUnwrap(list.subviews.first { $0 is BakeBorderRing })
      XCTAssertEqual(ring.frame, list.bounds, "scrolled by \(y)")
      XCTAssertFalse(list.visibleCells.isEmpty)
      for cell in list.visibleCells { XCTAssertGreaterThan(ring.layer.zPosition, cell.layer.zPosition) }
      XCTAssertTrue(list.hitTest(CGPoint(x: 50, y: y + 196), with: nil) === list, "a touch on the border")
    }
  }

  func testTheBorderTakesNoTouchAndIsNoElement() throws {
    for border in borders {
      for tag in [0, scroller] {
        try page(border, tag: tag) { page in
          XCTAssertTrue(page.clip.hitTest(CGPoint(x: 50, y: 50), with: nil) === page.fill, "\(border) on \(tag)")
          XCTAssertTrue(page.clip.hitTest(bottom[0], with: nil) === page.clip, "\(border) on \(tag): the border")
          for ring in page.clip.subviews where ring.bakeIsDecoration {
            XCTAssertFalse(ring.isUserInteractionEnabled)
            XCTAssertFalse(ring.isAccessibilityElement)
            XCTAssertTrue(ring.accessibilityElementsHidden)
          }
        }
      }
    }
  }

  /// The support page names this limit: two layers that are faded one by one would show each other.
  func testAFadedBoxKeepsItsSeeThroughBorderAsItWas() throws {
    for tag in [0, scroller] {
      try page("faint faded", tag: tag) { page in
        XCTAssertNil(page.backdrop, "on \(tag)")
        XCTAssertNil(page.clip.layer.mask, "on \(tag)")
        XCTAssertEqual(page.clip.layer.borderWidth, 4, "on \(tag)")
        bake_native_node_set_opacity_direct(page.doc, page.node, 1)
        page.commit()
        XCTAssertNotNil(page.backdrop, "no longer faded, on \(tag)")
        XCTAssertEqual(page.clip.layer.borderWidth, 0, "on \(tag)")
        try assertBorder(page, "faint", at: bottom, "no longer faded, on \(tag)")
        bake_native_node_set_opacity_direct(page.doc, page.node, 0.5)
        page.commit()
        XCTAssertNil(page.clip.layer.mask, "faded again, on \(tag)")
        XCTAssertEqual(page.clip.layer.borderWidth, 4, "faded again, on \(tag)")
      }
    }
  }

  /// The style checks refuse dashes and dots, so no app draws them. If one gets here it has the drawing it
  /// had: never a solid line, no cover above the children and no layer behind the view.
  func testABorderWithGapsNeverTurnsSolid() throws {
    for border in ["equal", "faint", "uneven", "faintuneven", "bottom", "faintbottom", "sides", "faintsides"] {
      for style in ["dashed", "dotted"] {
        for shape in ["", "round"] {
          let what = "\(border) \(style) \(shape)"
          try page(what, child: "") { page in
            assertNoNewDrawing(page, what)
            XCTAssertEqual(page.clip.layer.borderWidth, 0, "\(what): a layer border is solid")
            // The middle of the stroke on the bottom side.
            let y: CGFloat = border.contains("uneven") || border.contains("bottom") ? 96 : 98
            let line = try colors(page, at: (24...76).map { CGPoint(x: CGFloat($0), y: y) })
            XCTAssertTrue(line.contains { $0[0] < 170 && $0[2] > 200 }, "\(what): a dash")
            XCTAssertTrue(line.contains { $0[0] > 240 && $0[1] > 240 }, "\(what): a gap")
          }
          try page(what, tag: scroller) { page in assertNoNewDrawing(page, "\(what) on a scroll view") }
        }
      }
    }
  }

  private func assertNoNewDrawing(_ page: Page, _ what: String) {
    XCTAssertNil(page.backdrop, what)
    XCTAssertNil(page.clip.layer.mask, what)
    XCTAssertFalse(page.clip.subviews.contains { $0 is BakeBorderRing }, "\(what): a filled ring is solid")
    for layer in page.clip.layer.sublayers ?? [] {
      XCTAssertNotEqual(layer.zPosition, bakeAboveChildrenZ, "\(what): above the children")
    }
  }

  /// An inline `borderStyle: 'none'` comes with the width that was written next to it.
  func testABorderOfStyleNoneDrawsNothingAndCutsNothing() throws {
    var visual = bake_applied_visual()
    visual.opacity = 1
    visual.overflow_clip = 1
    visual.border_width = 8
    let shapes: [(widths: (Float, Float, Float, Float), sides: UInt8)] = [((8, 8, 8, 8), 0xF0), ((0, 0, 8, 0), 0x40)]
    for argb in [UInt32(0xFF00_00FF), 0x8000_00FF] {
      for (widths, sides) in shapes {
        for view in [BakeView(), BakeScrollView(), BakeCollectionList()] as [UIView] {
          let parent = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
          view.frame = CGRect(x: 0, y: 0, width: 100, height: 100)
          parent.addSubview(view)
          func apply(_ style: UInt8) {
            visual.border_argb = argb
            visual.border_widths = widths
            visual.border_style = sides | style
            if let box = view as? BakeView { box.applyVisual(visual) }
            else { view.bakeFramedViewExceptBoxAndText?.applyVisual(visual) }
          }
          // From a border that is drawn to one that is not.
          for style in [UInt8(3), 0, 3] {
            apply(style)
            guard style == 3 else { continue }
            let what = "\(type(of: view)), color \(argb), widths \(widths)"
            XCTAssertEqual(view.bakeClipBorder, .plain, what)
            XCTAssertNil(view.bakeClipBackdrop, what)
            XCTAssertNil(view.layer.mask, what)
            XCTAssertEqual(view.layer.borderWidth, 0, what)
            XCTAssertFalse(view.subviews.contains { $0 is BakeBorderRing }, what)
            XCTAssertEqual(bakeClipInsets(of: view), .zero, what)
          }
        }
      }
    }
  }

  func testTheBackdropFollowsItsViewAndLeavesWithTheBorder() throws {
    try page("faint") { page in
      let clip = page.clip
      let parent = try XCTUnwrap(clip.superview)
      let layer = try XCTUnwrap(page.backdrop?.layer)
      clip.transform = CGAffineTransform(translationX: 12, y: 7)
      clip.isHidden = true
      bakeLayoutOuterRing(of: clip)
      XCTAssertTrue(CATransform3DEqualToTransform(layer.transform, clip.layer.transform))
      XCTAssertTrue(layer.isHidden)
      clip.isHidden = false
      // A view that UIKit puts right below the box does not come over what the box draws behind it.
      let other = UIView(frame: clip.frame)
      parent.insertSubview(other, belowSubview: clip)
      bakeRestoreClipBackdrops(around: other, in: parent)
      let order = try XCTUnwrap(parent.layer.sublayers)
      let places = try [other.layer, layer, clip.layer].map { l in try XCTUnwrap(order.firstIndex { $0 === l }) }
      XCTAssertEqual(places, places.sorted())
      other.removeFromSuperview()
      clip.removeFromSuperview()
      XCTAssertNil(layer.superlayer)
      parent.addSubview(clip)
      XCTAssertTrue(layer.superlayer === parent.layer)
      page.setClass("clip equal")
      XCTAssertNil(layer.superlayer)
      XCTAssertNil(clip.layer.mask)
      XCTAssertEqual(clip.layer.borderWidth, 4)
    }
  }

  /// A shadow or an outline comes as a bitmap with the whole box in it, which lies behind the children.
  func testABitmapOfTheBoxLeavesTheBorderFreeOfTheChildren() throws {
    let pixels = [UInt8](repeating: 0, count: 16)
    for (border, borderWidth, masked) in [("equal", CGFloat(4), false), ("faint", 0, true)] {
      for pad in [CGFloat(0), 5] {
        try page(border) { page in
          let clip = try XCTUnwrap(page.clip as? BakeView)
          clip.applyEffectsBitmap(
            padLeft: pad, padTop: pad, padRight: pad, padBottom: pad, widthPx: 2, heightPx: 2,
            rgba: pixels, rgbaLen: pixels.count, scale: 1
          )
          XCTAssertEqual(clip.layer.borderWidth, borderWidth, "\(border), \(pad)")
          XCTAssertEqual(clip.layer.mask != nil, masked, "\(border), \(pad)")
          let behind = bakeAuxState(for: clip, create: false)?.effectsHostLayer
          XCTAssertEqual(behind != nil, masked || pad > 0, "\(border), \(pad): the bitmap is outside the mask")
          if masked { XCTAssertEqual(page.backdrop?.layer.isHidden, true, "\(border), \(pad): the box is drawn once") }
          clip.clearEffectsBitmap()
          try assertBorder(page, border, at: bottom, "without the bitmap")
        }
      }
    }
  }
}
#endif
