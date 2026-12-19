#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class BakeEffectsLayerTests: XCTestCase {
  func testOpacityAndTransformFastPathSyncEffectsHostLayer() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let root = BakeView(frame: window.bounds)
    root.backgroundColor = .white
    let behind = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    behind.backgroundColor = .red
    let glass = BakeView(frame: CGRect(x: 20, y: 20, width: 120, height: 80))
    root.addSubview(behind)
    root.addSubview(glass)
    window.addSubview(root)
    window.isHidden = false
    root.layoutIfNeeded()

    var visual = bake_applied_visual()
    visual.bg_argb = 0x1AFF_FFFF
    visual.opacity = 1.0
    visual.overflow_clip = 1
    visual.radius_tl = 10
    visual.radius_br = 6
    glass.applyVisual(visual)

    let rgba: [UInt8] = Array(repeating: 255, count: 4 * 4 * 4)
    rgba.withUnsafeBufferPointer { buf in
      glass.applyEffectsBitmap(
        padLeft: 4, padTop: 4, padRight: 4, padBottom: 4,
        widthPx: 4, heightPx: 4, rgba: buf.baseAddress!, rgbaLen: buf.count,
        scale: 1
      )
    }

    guard let effectsHost = bakeAuxState(for: glass, create: false)?.effectsHostLayer
    else {
      XCTFail("expected effectsHostLayer to exist")
      return
    }
    XCTAssertTrue(glass.clipsToBounds)
    XCTAssertTrue(glass.layer.mask is CAShapeLayer)
    XCTAssertEqual(effectsHost.opacity, 1.0, accuracy: 0.01)

    // Opacity-only fast path in BakeView.applyVisual must propagate to the effects layer.
    visual.opacity = 0.25
    glass.applyVisual(visual)
    XCTAssertEqual(effectsHost.opacity, 0.25, accuracy: 0.01)

    // Direct transform transition without an outer ring must also move the effects layer.
    var xform = bake_transform2d()
    xform.a = 1
    xform.d = 1
    xform.tx = 18
    xform.ty = -12
    glass.applyDirectTransform(xform, ox: 50, oy: 50)
    XCTAssertEqual(effectsHost.position.x, glass.layer.position.x, accuracy: 0.5)
    XCTAssertEqual(effectsHost.position.y, glass.layer.position.y, accuracy: 0.5)
    glass.clearEffectsBitmap()
    XCTAssertTrue(glass.clipsToBounds)
    XCTAssertTrue(glass.layer.mask is CAShapeLayer)
  }

  func testBackgroundColorTransitionUpdatesClippedShadowedView() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let root = BakeView(frame: window.bounds)
    let card = BakeView(frame: CGRect(x: 20, y: 20, width: 120, height: 80))
    root.addSubview(card)
    window.addSubview(root)
    window.isHidden = false
    root.layoutIfNeeded()

    var visual = bake_applied_visual()
    visual.bg_argb = 0xFFFF_0000
    visual.opacity = 1.0
    visual.overflow_clip = 1
    card.applyVisual(visual)

    let rgba: [UInt8] = Array(repeating: 255, count: 4 * 4 * 4)
    rgba.withUnsafeBufferPointer { buf in
      card.applyEffectsBitmap(
        padLeft: 6, padTop: 6, padRight: 6, padBottom: 6,
        widthPx: 4, heightPx: 4, rgba: buf.baseAddress!, rgbaLen: buf.count,
        scale: 1
      )
    }
    XCTAssertNotNil(bakeAuxState(for: card, create: false)?.effectsHostLayer)
    XCTAssertEqual(card.backgroundColor, .clear)

    // Midpoint background-color transition tick must paint the interpolated color on the
    // clipped view rather than resetting to `.clear` and freezing on the stale bitmap.
    visual.bg_argb = 0xFF80_40C0
    card.applyVisual(visual)

    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    XCTAssertTrue(card.backgroundColor?.getRed(&r, green: &g, blue: &b, alpha: &a) ?? false)
    XCTAssertEqual(r, CGFloat(0x80) / 255.0, accuracy: 0.01)
    XCTAssertEqual(g, CGFloat(0x40) / 255.0, accuracy: 0.01)
    XCTAssertEqual(b, CGFloat(0xC0) / 255.0, accuracy: 0.01)
    XCTAssertEqual(a, 1.0, accuracy: 0.01)
  }
}
#endif
