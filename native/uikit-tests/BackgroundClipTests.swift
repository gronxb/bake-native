#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// `background-clip`: with `padding-box` the background (colour and gradient) stops at the inner
/// edge of the border, so a transparent border shows what is behind the view; with `border-box`
/// (the initial value) it runs under the border. Chromium paints both this way.
@MainActor
final class BackgroundClipTests: XCTestCase {
  private let red: UInt32 = 0xFFFF_0000
  private let blue: UInt32 = 0xFF00_00FF

  private func visual(clip: UInt8, border: Float = 4, borderArgb: UInt32 = 0x0000_0000, radius: Float = 0) -> bake_applied_visual {
    var v = bake_applied_visual()
    v.bg_argb = red
    v.opacity = 1
    v.border_width = border
    v.border_argb = borderArgb
    v.border_style = border > 0 ? 0x0F << 4 : 0
    v.radius_tl = radius
    v.radius_tr = radius
    v.radius_br = radius
    v.radius_bl = radius
    v.background_clip = clip
    v.border_widths = (border, border, border, border)
    return v
  }

  /// RGBA of each pixel of `view` drawn at 1x over white.
  private func render(_ view: UIView) throws -> (Int, Int, [UInt8]) {
    view.layoutIfNeeded()
    let w = Int(view.bounds.width)
    let h = Int(view.bounds.height)
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = try XCTUnwrap(
      CGContext(
        data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    )
    ctx.setFillColor(UIColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: 1, y: -1)
    view.layer.render(in: ctx)
    return (w, h, pixels)
  }

  private func pixel(_ img: (Int, Int, [UInt8]), _ x: Int, _ y: Int) -> (UInt8, UInt8, UInt8) {
    let i = (y * img.0 + x) * 4
    return (img.2[i], img.2[i + 1], img.2[i + 2])
  }

  private func isWhite(_ p: (UInt8, UInt8, UInt8)) -> Bool { p.0 > 240 && p.1 > 240 && p.2 > 240 }
  private func isRed(_ p: (UInt8, UInt8, UInt8)) -> Bool { p.0 > 240 && p.1 < 15 && p.2 < 15 }
  /// A CAGradientLayer's red after Core Animation's colour matching (about 255, 38, 0).
  private func isGradientRed(_ p: (UInt8, UInt8, UInt8)) -> Bool { p.0 > 240 && p.1 < 60 && p.2 < 15 }

  func testPaddingBoxLeavesATransparentBorderUnpainted() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    view.applyVisual(visual(clip: 1))
    let img = try render(view)
    for (x, y) in [(1, 1), (2, 20), (20, 3), (38, 20), (20, 37)] {
      XCTAssertTrue(isWhite(pixel(img, x, y)), "border pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    for (x, y) in [(4, 4), (20, 20), (35, 35), (4, 35)] {
      XCTAssertTrue(isRed(pixel(img, x, y)), "padding pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
  }

  /// Measured in Chromium 159.0.8154.6: a box without a height or a width shows 0 of the 800 px of its child when its
  /// `overflow` clips, and all of them when it is visible.
  func testAnEmptyBoxThatClipsShowsNoChild() throws {
    func shown(_ box: UIView, _ size: CGSize) throws -> Int {
      let page = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 100))
      page.backgroundColor = .white
      box.frame = CGRect(origin: CGPoint(x: 40, y: 24), size: size)
      let child = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 20))
      child.applyVisual(visual(clip: 0, border: 0))
      box.addSubview(child)
      page.addSubview(box)
      let img = try render(page)
      return (0..<100).reduce(0) { sum, y in sum + (0..<160).filter { isRed(pixel(img, $0, y)) }.count }
    }
    func box(clips: Bool) -> BakeView {
      let view = BakeView(frame: .zero)
      var v = visual(clip: 0, border: 0)
      v.bg_argb = 0
      v.overflow_clip = clips ? 1 : 0
      view.applyVisual(v)
      return view
    }
    let flat = CGSize(width: 60, height: 0)
    let thin = CGSize(width: 0, height: 60)
    XCTAssertEqual(try shown(box(clips: true), flat), 0, "no height")
    XCTAssertEqual(try shown(box(clips: true), thin), 0, "no width")
    XCTAssertEqual(try shown(BakeScrollView(frame: .zero), flat), 0, "a ScrollView without a height")
    XCTAssertEqual(try shown(box(clips: false), flat), 800, "visible overflow, no height")
    XCTAssertEqual(try shown(box(clips: false), thin), 800, "visible overflow, no width")
  }

  /// The same with round corners, through a document: the core makes a radius fit the box before it sends it, so an
  /// empty box has none. A layer that kept its 8 px radius at height 0 would show a part of the child.
  func testARoundBoxThatClosesShowsNoChild() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let css = """
      .page { width: 160px; height: 100px; padding: 24px 40px }
      .panel { border-radius: 8px } .clips { overflow: hidden }
      .open { width: 60px; height: 20px } .flat { width: 60px; height: 0 } .thin { width: 0; height: 40px }
      .child { width: 40px; height: 20px; flex-shrink: 0; background-color: #ff0000 }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    func name(_ node: OpaquePointer, _ name: String) {
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    }
    func add(_ classes: String, to parent: OpaquePointer?) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      name(node, classes)
      bake_native_node_insert(parent, node, nil)
      return node
    }
    let page = try add("page", to: bake_native_doc_root(doc))
    let panel = try add("panel", to: page)
    _ = try add("child", to: panel)
    func shown(_ classes: String) throws -> (red: Int, radius: CGFloat) {
      name(panel, "panel \(classes)")
      _ = bake_native_doc_commit(doc, 320, 480)
      let img = try render(bakeMountedView(try XCTUnwrap(bake_native_node_view(page))))
      let red = (0..<img.1).reduce(0) { sum, y in sum + (0..<img.0).filter { isRed(pixel(img, $0, y)) }.count }
      return (red, bakeMountedView(try XCTUnwrap(bake_native_node_view(panel))).layer.cornerRadius)
    }
    let opened = try shown("clips open")
    XCTAssertTrue((700..<800).contains(opened.red), "open: all but the two corners on the left, \(opened.red)")
    XCTAssertEqual(opened.radius, 8, "open")
    for empty in ["flat", "thin"] {
      let closed = try shown("clips \(empty)")
      XCTAssertEqual(closed.red, 0, "\(empty), clips")
      XCTAssertEqual(closed.radius, 0, "\(empty), clips")
      XCTAssertEqual(try shown(empty).red, 800, "\(empty), visible overflow")
      XCTAssertEqual(try shown("clips open").red, opened.red, "open again after \(empty)")
    }
  }

  /// Calibration: border-box (and padding-box set back to border-box) paints under the border.
  func testBorderBoxPaintsUnderTheBorderAndPaddingBoxCanBeTurnedOff() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    view.applyVisual(visual(clip: 1))
    view.applyVisual(visual(clip: 0))
    let img = try render(view)
    for (x, y) in [(1, 1), (2, 20), (20, 37), (20, 20)] {
      XCTAssertTrue(isRed(pixel(img, x, y)), "pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    XCTAssertNil(bakePaddingBoxBackground(of: view))
  }

  func testPaddingBoxFollowsAResizeAndABackgroundChange() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    view.applyVisual(visual(clip: 1))
    view.applyFrame(CGRect(x: 0, y: 0, width: 60, height: 30))
    var v = visual(clip: 1)
    v.bg_argb = blue
    view.applyVisual(v)
    let img = try render(view)
    XCTAssertTrue(isWhite(pixel(img, 57, 15)), "\(pixel(img, 57, 15))")
    XCTAssertTrue(isWhite(pixel(img, 30, 28)), "\(pixel(img, 30, 28))")
    let inner = pixel(img, 55, 25)
    XCTAssertTrue(inner.2 > 240 && inner.0 < 15, "\(inner)")
  }

  func testPaddingBoxClipsAGradientToThePaddingBox() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    var v = visual(clip: 1)
    v.gradient.stop_count = 2
    v.gradient.colors.0 = red
    v.gradient.colors.1 = red
    v.gradient.stops.0 = 0
    v.gradient.stops.1 = 1
    view.applyVisual(v)
    view.applyFrame(view.frame)
    let img = try render(view)
    XCTAssertTrue(isWhite(pixel(img, 1, 20)), "\(pixel(img, 1, 20))")
    XCTAssertTrue(isWhite(pixel(img, 20, 38)), "\(pixel(img, 20, 38))")
    XCTAssertTrue(isGradientRed(pixel(img, 5, 20)), "\(pixel(img, 5, 20))")
    XCTAssertTrue(isGradientRed(pixel(img, 20, 34)), "\(pixel(img, 20, 34))")
  }

  /// The padding-box background is not one of the core's children: a child inserted at core
  /// index i lands after the first i children, and the background stays behind them.
  func testChildIndexesSkipThePaddingBoxBackground() throws {
    let host = BakeUIKitHost()
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    parent.applyVisual(visual(clip: 1))
    let c0 = BakeView(frame: .zero)
    let c1 = BakeView(frame: .zero)
    let mid = BakeView(frame: .zero)
    host.insertChild(parent: parent, child: c0, index: 0)
    host.insertChild(parent: parent, child: c1, index: 1)
    host.insertChild(parent: parent, child: mid, index: 1)
    let bg = try XCTUnwrap(bakePaddingBoxBackground(of: parent))
    XCTAssertTrue(parent.subviews.first === bg)
    XCTAssertEqual(parent.subviews.filter { !($0 is BakeDecorationView) }, [c0, mid, c1])
  }

  func testChildOrderWhenBackgroundChangesBetweenInserts() {
    let host = BakeUIKitHost()
    let parent = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    let children = (0..<5).map { _ in BakeView(frame: .zero) }
    host.insertChild(parent: parent, child: children[0], index: 0)
    host.insertChild(parent: parent, child: children[4], index: 1)
    host.insertChild(parent: parent, child: children[2], index: 1)
    XCTAssertEqual(parent.subviews, [children[0], children[2], children[4]])
    parent.applyVisual(visual(clip: 1))
    host.insertChild(parent: parent, child: children[1], index: 1)
    XCTAssertTrue(parent.subviews.first is BakePaddingBoxBackground)
    parent.applyVisual(visual(clip: 0))
    host.insertChild(parent: parent, child: children[3], index: 3)
    XCTAssertEqual(parent.subviews, children)
  }

  func testInsertAfterReorderingAndReparentingPlainChildren() {
    let host = BakeUIKitHost()
    let parent = BakeView(frame: .zero)
    let other = BakeView(frame: .zero)
    let first = BakeView(frame: .zero)
    let second = BakeView(frame: .zero)
    let third = BakeView(frame: .zero)
    parent.addSubview(second)
    parent.addSubview(first)
    parent.insertSubview(first, at: 0)
    host.insertChild(parent: other, child: second, index: 0)
    host.insertChild(parent: parent, child: third, index: 2)
    host.insertChild(parent: parent, child: second, index: 1)
    XCTAssertEqual(parent.subviews, [first, second, third])
    XCTAssertTrue(other.subviews.isEmpty)
  }

  /// The inner radius is the outer radius less the border, at least 0 (CSS Backgrounds 3 §4.2).
  func testInnerRadiusIsTheOuterRadiusLessTheBorder() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    bakeAuxState(for: view, create: true)?.borderPaint.contour = SIMD8(repeating: 6)
    view.applyVisual(visual(clip: 1, radius: 10))
    let bg = try XCTUnwrap(bakePaddingBoxBackground(of: view))
    view.layoutIfNeeded()
    XCTAssertEqual(bg.layer.cornerRadius, 6)
    XCTAssertEqual(bg.frame, CGRect(x: 4, y: 4, width: 32, height: 32))
    bakeAuxState(for: view, create: true)?.borderPaint.contour = .zero
    view.applyVisual(visual(clip: 1, radius: 3))
    view.layoutIfNeeded()
    XCTAssertEqual(bg.layer.cornerRadius, 0)
  }
  /// Every view kind that draws a background clips it to the padding box: the repro
  /// `<span style="border:4px solid transparent;background:red;background-clip:padding-box">x</span>`
  /// (a text view) and one view per kind. The transparent border shows white; the padding box is red.
  private func assertPaddingBox(_ name: String, _ view: UIView, scrolledTo offset: CGPoint? = nil) throws {
    guard let framed = view as? BakeFramedView else { return XCTFail("\(name) is not a framed view") }
    framed.applyFrame(CGRect(x: 0, y: 0, width: 40, height: 40))
    framed.applyVisual(visual(clip: 1))
    if let offset, let scroll = view as? UIScrollView {
      scroll.contentSize = CGSize(width: 40, height: 400)
      scroll.contentOffset = offset
      scroll.layoutIfNeeded()
    }
    let img = try render(view)
    for (x, y) in [(20, 1), (38, 20), (20, 38), (1, 38), (38, 38)] {
      XCTAssertTrue(isWhite(pixel(img, x, y)), "\(name): border pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    for (x, y) in [(30, 30), (34, 6), (6, 34)] {
      XCTAssertTrue(isRed(pixel(img, x, y)), "\(name): padding pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
  }

  func testPaddingBoxOnText() throws {
    let text = BakeText(frame: .zero)
    text.applyTextForTesting("x", fontSize: 10, lineHeight: 12)
    try assertPaddingBox("text", text)
  }

  func testPaddingBoxOnTextInput() throws { try assertPaddingBox("input", BakeTextInput(frame: .zero)) }
  func testPaddingBoxOnTextArea() throws { try assertPaddingBox("textarea", BakeTextArea()) }
  func testPaddingBoxOnScrollView() throws {
    try assertPaddingBox("scroll", BakeScrollView(frame: .zero))
    try assertPaddingBox("scroll (scrolled)", BakeScrollView(frame: .zero), scrolledTo: CGPoint(x: 0, y: 100))
  }
  /// A scrolled text area keeps its padding-box background on the visible box (Core Animation
  /// renders a scrolled UITextView blank, so the placement is checked, not pixels).
  func testPaddingBoxOnTextAreaStaysPutWhileScrolling() throws {
    let area = BakeTextArea()
    area.text = Array(repeating: "line", count: 60).joined(separator: "\n")
    area.applyFrame(CGRect(x: 0, y: 0, width: 40, height: 40))
    area.applyVisual(visual(clip: 1))
    area.contentOffset = CGPoint(x: 0, y: 100)
    area.layoutIfNeeded()
    let bg = try XCTUnwrap(bakePaddingBoxBackground(of: area))
    XCTAssertEqual(bg.frame, CGRect(x: 4, y: 104, width: 32, height: 32))
  }
  func testPaddingBoxOnList() throws { try assertPaddingBox("list", BakeCollectionList()) }
  func testPaddingBoxOnImage() throws { try assertPaddingBox("image", BakeImageView(frame: .zero)) }
  func testPaddingBoxOnSvg() throws { try assertPaddingBox("svg", BakeSvgView(frame: .zero)) }
  func testPaddingBoxOnChart() throws { try assertPaddingBox("chart", BakeChartView(frame: .zero)) }
  /// The platform select button draws its translucent gray over the whole box: the border shows
  /// that gray over white (no red), the padding box that gray over red.
  func testPaddingBoxOnSelect() throws {
    let select = BakeControlContainer(frame: .zero)
    select.applyControl(kind: 4, value: "", checked: false, disabled: false, numericValue: 0)
    select.applyFrame(CGRect(x: 0, y: 0, width: 40, height: 40))
    select.applyVisual(visual(clip: 1))
    let img = try render(select)
    for (x, y) in [(20, 1), (38, 20), (20, 38), (1, 20)] {
      let p = pixel(img, x, y)
      XCTAssertTrue(p.1 > 200 && p.2 > 200, "select: border pixel (\(x),\(y)) is \(p)")
    }
    for (x, y) in [(30, 30), (6, 34)] {
      let p = pixel(img, x, y)
      XCTAssertTrue(p.0 > 200 && p.1 < 60 && p.2 < 60, "select: padding pixel (\(x),\(y)) is \(p)")
    }
  }

  /// `opacity: 0` on a select (Universal UI's Picker lays one over its drawn field): nothing of it
  /// is drawn, but a finger and accessibility still reach it, as in Chromium.
  func testATransparentSelectIsInvisibleButTappableAndAccessible() throws {
    let host = UIView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    let select = BakeControlContainer(frame: .zero)
    select.applyControl(kind: 4, value: "", checked: false, disabled: false, numericValue: 0)
    select.applyFrame(CGRect(x: 0, y: 0, width: 40, height: 40))
    var v = visual(clip: 0, border: 0)
    v.opacity = 0
    select.applyVisual(v)
    host.addSubview(select)
    let img = try render(host)
    for (x, y) in [(20, 20), (2, 2), (38, 38)] {
      XCTAssertTrue(isWhite(pixel(img, x, y)), "transparent select pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    let hit = host.hitTest(CGPoint(x: 20, y: 20), with: nil)
    XCTAssertTrue(hit != nil && hit !== host && hit!.isDescendant(of: select), "a tap reaches the select, not \(String(describing: hit))")
    XCTAssertGreaterThanOrEqual(select.alpha, 0.01, "UIKit keeps it in the accessibility tree")
    // Calibration: opacity back to 1 draws it again.
    v.opacity = 1
    select.applyVisual(v)
    XCTAssertFalse(isWhite(pixel(try render(host), 20, 20)), "an opaque select is drawn")
  }

  /// Chromium paints a meter's and a spinner's (a span on the web) background behind the control:
  /// the corner of the box, outside the platform control, is the background.
  func testMeterAndSpinnerPaintTheirBackground() throws {
    for (name, kind) in [("meter", UInt8(7)), ("spinner", UInt8(6))] {
      let control = BakeControlContainer(frame: .zero)
      control.applyControl(kind: kind, value: "", checked: false, disabled: false, numericValue: 0.5)
      control.applyFrame(CGRect(x: 0, y: 0, width: 60, height: 30))
      control.applyVisual(visual(clip: 0, border: 0))
      let img = try render(control)
      XCTAssertTrue(isRed(pixel(img, 1, 1)), "\(name): corner pixel is \(pixel(img, 1, 1))")
    }
  }

  /// `border-width: 2px 8px; border-radius: 10px`: Chromium's padding box has elliptical corners
  /// (horizontal radius 10 - 8, vertical 10 - 2). Red coverage (0-255) at the top-left corner from
  /// Chromium (tests/e2e/parity5/inner-corner-probe.ts); the wider border on both axes (a 2px
  /// circle) gives about 255 at (8, 4) and is rejected.
  func testUnequalBordersShapeEachAxisOfTheInnerCorner() throws {
    let view = BakeView(frame: CGRect(x: 0, y: 0, width: 60, height: 40))
    var v = visual(clip: 1, border: 8, radius: 10)
    v.border_widths = (2, 8, 2, 8)
    bakeAuxState(for: view, create: true)?.borderPaint.contour = SIMD8(2, 8, 2, 8, 2, 8, 2, 8)
    view.applyVisual(v)
    let img = try render(view)
    let chromium: [((Int, Int), Int)] = [((8, 3), 33), ((8, 4), 128), ((8, 6), 208), ((8, 10), 255), ((9, 2), 156), ((7, 10), 0), ((10, 1), 0)]
    for ((x, y), want) in chromium {
      let got = 255 - Int(pixel(img, x, y).1)  // red over white: 255 - green
      XCTAssertLessThanOrEqual(abs(got - want), 40, "coverage at (\(x),\(y)) is \(got), Chromium \(want)")
    }
  }

  /// The same box with a visible border on every kind: the border is a ring of the side widths
  /// (2px top / bottom, 8px left / right), not one width all around.
  func testUnequalSolidBorderIsARingOfTheSideWidths() throws {
    for (name, view) in [("box", BakeView(frame: .zero) as UIView), ("input", BakeTextInput(frame: .zero)), ("scroll", BakeScrollView(frame: .zero))] {
      (view as! BakeFramedView).applyFrame(CGRect(x: 0, y: 0, width: 60, height: 40))
      var v = visual(clip: 1, border: 8, borderArgb: blue, radius: 0)
      v.border_widths = (2, 8, 2, 8)
      bakeAuxState(for: view, create: true)?.borderPaint.unequal = true
      (view as! BakeFramedView).applyVisual(v)
      let img = try render(view)
      let isBlue = { (p: (UInt8, UInt8, UInt8)) in p.2 > 240 && p.0 < 15 }
      for (x, y) in [(3, 20), (6, 20), (56, 20), (30, 0), (30, 39)] {
        XCTAssertTrue(isBlue(pixel(img, x, y)), "\(name): border pixel (\(x),\(y)) is \(pixel(img, x, y))")
      }
      for (x, y) in [(30, 3), (30, 36), (9, 20), (50, 20)] {
        XCTAssertTrue(isRed(pixel(img, x, y)), "\(name): padding pixel (\(x),\(y)) is \(pixel(img, x, y))")
      }
    }
  }

  /// A spread-only `box-shadow` ring (`border_curve` bit 1 = 0x02, e.g. Tailwind `ring-1`) paints
  /// outside the element's border box with spread corner radii and is not clipped by the element's
  /// own `overflow: hidden` (`clipsToBounds`), matching Chromium and GPUI.
  func testOuterRingPaintsOutsideBoundsEvenWithOverflowClip() throws {
    let parent = UIView(frame: CGRect(x: 0, y: 0, width: 60, height: 60))
    parent.backgroundColor = .white
    let card = BakeView(frame: .zero)
    parent.addSubview(card)
    card.applyFrame(CGRect(x: 10, y: 10, width: 40, height: 40))
    var v = visual(clip: 0, border: 2, borderArgb: blue, radius: 8)
    v.bg_argb = 0xFFFF_FFFF
    v.border_curve = 0x02
    v.overflow_clip = 1
    card.applyVisual(v)
    let img = try render(parent)
    let isBlue = { (p: (UInt8, UInt8, UInt8)) in p.2 > 240 && p.0 < 15 }
    for (x, y) in [(8, 30), (9, 30), (50, 30), (51, 30), (30, 8), (30, 9), (30, 50), (30, 51)] {
      XCTAssertTrue(isBlue(pixel(img, x, y)), "outer ring pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    for (x, y) in [(10, 30), (11, 30), (48, 30), (49, 30), (30, 10), (30, 49)] {
      XCTAssertTrue(isWhite(pixel(img, x, y)), "inner edge pixel (\(x),\(y)) is \(pixel(img, x, y))")
    }
    card.removeFromSuperview()
    let afterRemove = try render(parent)
    XCTAssertTrue(isWhite(pixel(afterRemove, 9, 30)), "ring layer must detach when card leaves superview")
  }

  /// HTML `<input type="checkbox">` and `<input type="radio">` lay out as 13×13 boxes; their
  /// UIKit control subviews must stay inside those bounds rather than overflowing 1.5pt outside.
  func testCheckboxAndRadioStayInsideTheirLayoutBounds() throws {
    for (name, kind) in [("checkbox", UInt8(2)), ("radio", UInt8(12))] {
      let parent = UIView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
      parent.backgroundColor = .white
      let ctrl = BakeControlContainer(frame: .zero)
      parent.addSubview(ctrl)
      ctrl.applyControl(kind: kind, value: "", checked: true, disabled: false, numericValue: 0)
      ctrl.applyFrame(CGRect(x: 10, y: 10, width: 13, height: 13))
      let img = try render(parent)
      for (x, y) in [(8, 16), (9, 16), (23, 16), (24, 16), (16, 8), (16, 9), (16, 23), (16, 24)] {
        XCTAssertTrue(isWhite(pixel(img, x, y)), "\(name) overflowed its 13x13 box at (\(x),\(y)): \(pixel(img, x, y))")
      }
      XCTAssertFalse(isWhite(pixel(img, 16, 16)), "\(name) should still paint inside its 13x13 box")
    }
  }
}
#endif
