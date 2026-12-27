#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A `backdrop-filter` blur snapshots what lies behind its element with the element and what
/// covers it hidden for a moment. A layout pass the tree still owes must not run inside that
/// moment: it would see the element (a dialog's scrim) hidden and act on it, as the fixed overlay
/// did when it tore down an open dialog and took its text field's keyboard focus away.
@MainActor
final class BackdropSnapshotTests: XCTestCase {
  /// A root that records, on each layout pass, whether the blurred element was hidden.
  private final class Root: UIView {
    weak var watched: UIView?
    var sawHidden: [Bool] = []
    override func layoutSubviews() {
      super.layoutSubviews()
      if let watched { sawHidden.append(watched.isHidden) }
    }
  }

  private func scene() -> (window: UIWindow, root: Root, scrim: UIView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
    let root = Root(frame: window.bounds)
    root.backgroundColor = .white
    let behind = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    behind.backgroundColor = .red
    let scrim = UIView(frame: root.bounds)
    scrim.backgroundColor = UIColor.black.withAlphaComponent(0.1)
    root.addSubview(behind)
    root.addSubview(scrim)
    window.addSubview(root)
    window.isHidden = false
    root.layoutIfNeeded()
    root.watched = scrim
    return (window, root, scrim)
  }

  func testALayoutTheTreeOwesRunsWithTheBlurredElementShown() {
    let (window, root, scrim) = scene()
    defer { window.isHidden = true }
    root.sawHidden = []
    root.setNeedsLayout()
    bakeRefreshBackdropBlur(for: scrim, in: root, radiusPt: 4)
    XCTAssertFalse(root.sawHidden.contains(true), "a layout pass saw the scrim hidden: \(root.sawHidden)")
    XCTAssertFalse(scrim.isHidden)
  }

  func testBlurBlendsBackdropPixelsButExcludesTheElementAndForeground() throws {
    let (window, root, scrim) = scene()
    defer { window.isHidden = true }
    let foreground = UIView(frame: root.bounds)
    foreground.backgroundColor = .green
    root.addSubview(foreground)
    scrim.backgroundColor = .blue
    bakeRefreshBackdropBlur(for: scrim, in: root, radiusPt: 8)
    let layer = try XCTUnwrap(bakeBackdropBlurLayer(of: scrim, create: false))
    let image = try XCTUnwrap(layer.contents) as! CGImage
    let edge = sampleRGB(of: image, x: image.width / 2, y: image.height / 3)
    // The red/white edge lies exactly one third down the capture.
    XCTAssertGreaterThan(edge.r, 240)
    XCTAssertTrue((60...200).contains(edge.g))
    XCTAssertEqual(edge.g, edge.b, accuracy: 3)
    XCTAssertFalse(foreground.isHidden)
    XCTAssertFalse(scrim.isHidden)
  }

  private func sampleCenterRGB(of cgImage: CGImage) -> (r: UInt8, g: UInt8, b: UInt8) {
    var pixel: [UInt8] = [0, 0, 0, 0]
    let ctx = CGContext(
      data: &pixel,
      width: 1,
      height: 1,
      bitsPerComponent: 8,
      bytesPerRow: 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    ctx.draw(cgImage, in: CGRect(x: -cgImage.width / 2, y: -cgImage.height / 2, width: cgImage.width, height: cgImage.height))
    return (pixel[0], pixel[1], pixel[2])
  }

  func testOpacityAndTransformFastPathSyncBackdropBlurAndEffectsHostLayers() {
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
    defer { window.isHidden = true }
    root.layoutIfNeeded()

    var visual = bake_applied_visual()
    visual.bg_argb = 0x1AFF_FFFF
    visual.opacity = 1.0
    visual.overflow_clip = 1
    glass.applyVisual(visual)

    bakeSetBackdropBlurRadius(4, on: glass)
    bakeRefreshBackdropBlur(for: glass, in: root, radiusPt: 4)
    let rgba: [UInt8] = Array(repeating: 255, count: 4 * 4 * 4)
    rgba.withUnsafeBufferPointer { buf in
      glass.applyEffectsBitmap(
        padLeft: 4, padTop: 4, padRight: 4, padBottom: 4,
        widthPx: 4, heightPx: 4, rgba: buf.baseAddress!, rgbaLen: buf.count,
        scale: 1
      )
    }

    guard let blurLayer = bakeBackdropBlurLayer(of: glass, create: false),
          let effectsHost = bakeAuxState(for: glass, create: false)?.effectsHostLayer
    else {
      XCTFail("expected both backdropBlurLayer and effectsHostLayer to exist")
      return
    }
    XCTAssertEqual(blurLayer.opacity, 1.0, accuracy: 0.01)
    XCTAssertEqual(effectsHost.opacity, 1.0, accuracy: 0.01)

    // Opacity-only fast path in BakeView.applyVisual must propagate to both superlayer decorations.
    visual.opacity = 0.25
    glass.applyVisual(visual)
    XCTAssertEqual(blurLayer.opacity, 0.25, accuracy: 0.01)
    XCTAssertEqual(effectsHost.opacity, 0.25, accuracy: 0.01)

    // Direct transform transition without an outer ring must also move both superlayer decorations.
    var xform = bake_transform2d()
    xform.a = 1
    xform.d = 1
    xform.tx = 18
    xform.ty = -12
    glass.applyDirectTransform(xform, ox: 50, oy: 50)
    XCTAssertEqual(blurLayer.position.x, glass.layer.position.x, accuracy: 0.5)
    XCTAssertEqual(blurLayer.position.y, glass.layer.position.y, accuracy: 0.5)
    XCTAssertEqual(effectsHost.position.x, glass.layer.position.x, accuracy: 0.5)
    XCTAssertEqual(effectsHost.position.y, glass.layer.position.y, accuracy: 0.5)

    // Same-parent reordering (e.g. sendSubviewToBack) must keep blurLayer strictly below glass.layer.
    root.sendSubviewToBack(glass)
    bakeLayoutBackdropBlurLayer(of: glass)
    if let sublayers = root.layer.sublayers,
       let blurIdx = sublayers.firstIndex(of: blurLayer),
       let glassIdx = sublayers.firstIndex(of: glass.layer)
    {
      XCTAssertLessThan(blurIdx, glassIdx)
    } else {
      XCTFail("expected both blurLayer and glass.layer in root.layer.sublayers")
    }
  }

  /// The boxes here are not in a document, so no tick can ask for the picture. Which ticks do:
  /// `testAMotionFrameDrawsAGlassAgainOnlyForWhatItShows`.
  func testBackdropBlurFollowsTheOpacityBehindItAndItsOwn() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let root = BakeNativeRootView(frame: window.bounds)
    root.backgroundColor = .white
    window.addSubview(root)
    window.isHidden = false
    defer { window.isHidden = true }
    root.layoutIfNeeded()

    let behind = BakeView(frame: CGRect(x: 20, y: 20, width: 120, height: 120))
    behind.backgroundColor = .red
    behind.alpha = 0
    let glass = BakeView(frame: CGRect(x: 20, y: 20, width: 120, height: 120))
    glass.backgroundColor = UIColor.white.withAlphaComponent(0.1)
    glass.alpha = 0
    root.pageContentView.addSubview(behind)
    root.pageContentView.addSubview(glass)

    bakeSetBackdropBlurRadius(4, on: glass)
    root.host.backdropBlurViews.add(glass)

    // Frame 0: glass alpha == 0 clears its blur layer.
    root.host.refreshBackdropBlurs(in: root)
    XCTAssertNil(bakeBackdropBlurLayer(of: glass, create: false))

    // Mid-transition: both behind and glass rise to alpha 0.5.
    behind.alpha = 0.5
    glass.alpha = 0.5
    root.host.refreshBackdropBlurs(in: root)
    guard let midLayer = bakeBackdropBlurLayer(of: glass, create: false),
          let midRaw = midLayer.contents
    else {
      XCTFail("expected backdropBlurLayer to be recreated in mid-transition")
      return
    }
    let midCG = midRaw as! CGImage
    XCTAssertEqual(midLayer.opacity, 0.5, accuracy: 0.01)
    let midRGB = sampleCenterRGB(of: midCG)
    XCTAssertGreaterThan(midRGB.r, 200)
    XCTAssertLessThan(midRGB.g, 190)

    // Completion: both reach alpha 1.0.
    behind.alpha = 1.0
    glass.alpha = 1.0
    root.host.refreshBackdropBlurs(in: root)
    guard let endLayer = bakeBackdropBlurLayer(of: glass, create: false),
          let endRaw = endLayer.contents
    else {
      XCTFail("expected backdropBlurLayer after transition completes")
      return
    }
    let endCG = endRaw as! CGImage
    XCTAssertEqual(endLayer.opacity, 1.0, accuracy: 0.01)
    let endRGB = sampleCenterRGB(of: endCG)
    XCTAssertGreaterThan(endRGB.r, 200)
    XCTAssertLessThan(endRGB.g, 60)
  }

  func testTransitioningSiblingStaysVisibleAboveBackdropBlurLayer() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let root = BakeNativeRootView(frame: window.bounds)
    root.backgroundColor = .white
    window.addSubview(root)
    window.isHidden = false
    defer { window.isHidden = true }
    root.layoutIfNeeded()

    let glass = BakeView(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    glass.backgroundColor = UIColor.black.withAlphaComponent(0.15)
    let toast = BakeView(frame: CGRect(x: 20, y: 20, width: 160, height: 80))
    toast.backgroundColor = .green
    toast.alpha = 0
    toast.layer.zPosition = 20

    root.pageContentView.addSubview(glass)
    root.pageContentView.addSubview(toast)
    bakeSetBackdropBlurRadius(6, on: glass)
    root.host.backdropBlurViews.add(glass)

    root.host.refreshBackdropBlurs(in: root)
    toast.alpha = 1
    root.host.refreshBackdropBlurs(in: root)

    XCTAssertFalse(toast.isHidden)
    XCTAssertEqual(toast.alpha, 1.0, accuracy: 0.01)
    let blurLayer = bakeBackdropBlurLayer(of: glass, create: false)
    XCTAssertNotNil(blurLayer)
    if let blurLayer, let sublayers = glass.superview?.layer.sublayers,
       let blurIdx = sublayers.firstIndex(of: blurLayer),
       let glassIdx = sublayers.firstIndex(of: glass.layer)
    {
      XCTAssertLessThan(blurIdx, glassIdx)
      XCTAssertLessThan(blurLayer.zPosition, toast.layer.zPosition)
    }
  }

  private func sampleRGB(of cgImage: CGImage, x: Int, y: Int) -> (r: UInt8, g: UInt8, b: UInt8) {
    let w = cgImage.width
    let h = cgImage.height
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = CGContext(
      data: &pixels,
      width: w,
      height: h,
      bitsPerComponent: 8,
      bytesPerRow: w * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: w, height: h))
    let cx = min(max(0, x), w - 1)
    let cy = min(max(0, y), h - 1)
    let off = (cy * w + cx) * 4
    return (pixels[off], pixels[off + 1], pixels[off + 2])
  }

  func testBackdropBlurOverDarkBoxOnWhiteRootDoesNotBleedWhiteAtEdges() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 240, height: 240))
    let root = BakeView(frame: window.bounds)
    root.backgroundColor = .white
    let darkBox = BakeView(frame: CGRect(x: 40, y: 60, width: 120, height: 48))
    darkBox.backgroundColor = UIColor(red: 29.0 / 255.0, green: 78.0 / 255.0, blue: 216.0 / 255.0, alpha: 1)
    let glass = BakeView(frame: darkBox.bounds)
    darkBox.addSubview(glass)
    root.addSubview(darkBox)
    window.addSubview(root)
    window.isHidden = false
    defer { window.isHidden = true }
    root.layoutIfNeeded()

    bakeSetBackdropBlurRadius(20, on: glass)
    bakeRefreshBackdropBlur(for: glass, in: root, radiusPt: 20)

    guard let blurLayer = bakeBackdropBlurLayer(of: glass, create: false),
          let raw = blurLayer.contents
    else {
      XCTFail("expected backdropBlurLayer contents")
      return
    }
    let cg = raw as! CGImage
    let center = sampleRGB(of: cg, x: cg.width / 2, y: cg.height / 2)
    let edges = [
      sampleRGB(of: cg, x: 1, y: cg.height / 2),
      sampleRGB(of: cg, x: cg.width - 2, y: cg.height / 2),
      sampleRGB(of: cg, x: cg.width / 2, y: 1),
      sampleRGB(of: cg, x: cg.width / 2, y: cg.height - 2),
    ]
    for edge in edges {
      XCTAssertLessThanOrEqual(abs(Int(edge.r) - Int(center.r)), 4)
      XCTAssertLessThanOrEqual(abs(Int(edge.g) - Int(center.g)), 4)
      XCTAssertLessThanOrEqual(abs(Int(edge.b) - Int(center.b)), 4)
    }
  }
}
#endif
