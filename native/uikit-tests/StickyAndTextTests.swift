#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import Foundation
import UIKit
import XCTest

@MainActor
final class StickyAndTextTests: XCTestCase {
  func testPositionedMenuPaintsAboveFlowUntilItReturnsToFlow() {
    let menu = BakeView(frame: .zero)
    let row = BakeText(frame: .zero)
    var v = bake_applied_visual()
    v.opacity = 1
    for _ in 0..<2 {
      v.border_curve = 0x04
      menu.applyVisual(v)
      XCTAssertEqual(menu.layer.zPosition, 10)
      XCTAssertGreaterThan(menu.layer.zPosition, row.layer.zPosition)
      v.z_index = 1
      menu.applyVisual(v)
      XCTAssertGreaterThan(menu.layer.zPosition, 10)
      v.z_index = 0
      v.border_curve = 0
      menu.applyVisual(v)
      XCTAssertEqual(menu.layer.zPosition, row.layer.zPosition)
    }
  }

  func testZIndexAutoPositionedOverlayHitsAboveFollowingText() {
    let container = BakeView(frame: CGRect(x: 0, y: 0, width: 240, height: 60))
    let overlay = BakeView(frame: container.bounds)
    let underText = BakeText(frame: container.bounds)
    underText.isUserInteractionEnabled = true

    var posVis = bake_applied_visual()
    posVis.opacity = 1
    posVis.border_curve = 0x04
    overlay.applyVisual(posVis)

    var flowVis = bake_applied_visual()
    flowVis.opacity = 1
    underText.applyVisual(flowVis)

    // DOM order: positioned overlay FIRST, normal-flow text SECOND.
    container.addSubview(overlay)
    container.addSubview(underText)

    XCTAssertGreaterThan(overlay.layer.zPosition, underText.layer.zPosition)
    XCTAssertTrue(
      container.hitTest(CGPoint(x: 120, y: 30), with: nil) === overlay,
      "z-index: auto positioned overlay must receive hits before following normal-flow text"
    )
  }

  func testPageExposesAndHitsAPopoverOutsideItsEmptyAnchor() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let page = root.pageContentViewForTesting
    page.frame = root.bounds
    let anchor = BakeView(frame: CGRect(x: 16, y: 52, width: 358, height: 0))
    anchor.layer.zPosition = 1
    let popover = BakeView(frame: CGRect(x: 238, y: 8, width: 120, height: 32))
    popover.isAccessibilityElement = true
    anchor.addSubview(popover)
    page.addSubview(UIView(frame: CGRect(x: 16, y: 64, width: 358, height: 36)))
    page.addSubview(anchor)
    XCTAssertTrue((page.accessibilityElements?.first as? UIView) === popover)
    XCTAssertTrue(page.hitTest(CGPoint(x: 300, y: 80), with: nil) === popover)
  }

  func testStickyFooterUsesTheFirstLaidOutViewportBeforeAnyScroll() {
    let root = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 760))
    let scroll = BakeScrollView(frame: .zero)
    let footer = BakeView(frame: CGRect(x: 0, y: 500, width: 400, height: 40))
    let host = BakeUIKitHost()
    host.rootView = root
    root.addSubview(scroll)
    scroll.addSubview(footer)
    scroll.contentSize = CGSize(width: 400, height: 1040)
    host.setStickyForTesting(view: footer, edgeMask: 4, flowY: 500, flowH: 40, limitY: 0, limitH: 1040)
    for (height, top): (CGFloat, CGFloat) in [(760, 500), (400, 360), (760, 500)] {
      scroll.frame = CGRect(x: 0, y: 0, width: 400, height: height)
      scroll.layoutIfNeeded()
      XCTAssertEqual(footer.frame.minY, top, accuracy: 0.5)
    }
  }

  func testNestedStickyTracksTheUnconsumedScrollOfItsParent() {
    let root = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 300))
    let scroll = BakeScrollView(frame: root.bounds)
    scroll.contentSize = CGSize(width: 400, height: 1450)
    let outer = BakeView(frame: CGRect(x: 0, y: 50, width: 400, height: 300))
    let inner = BakeView(frame: CGRect(x: 0, y: 20, width: 400, height: 30))
    let host = BakeUIKitHost()
    host.rootView = root
    root.addSubview(scroll)
    scroll.addSubview(outer)
    outer.addSubview(inner)
    host.setStickyForTesting(view: inner, edgeMask: 1, insetTop: 30, flowY: 70, flowH: 30, limitY: 50, limitH: 300)
    host.setStickyForTesting(view: outer, edgeMask: 1, flowY: 50, flowH: 300, limitY: 50, limitH: 600)
    for (offset, top): (CGFloat, CGFloat) in [(100, 30), (400, 30), (30, 40)] {
      scroll.contentOffset = CGPoint(x: 0, y: offset)
      scroll.applyStickyOffsets()
      XCTAssertEqual(inner.convert(inner.bounds, to: root).minY, top, accuracy: 0.5)
    }
  }

  func testBottomUpInsertChildFlushesPendingStickyAndFixedSubtree() {
    let rootContainer = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let pageScrollView = BakeScrollView(frame: rootContainer.bounds)
    pageScrollView.contentSize = CGSize(width: 390, height: 2400)
    let pageContentView = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 2400))
    pageScrollView.addSubview(pageContentView)
    rootContainer.addSubview(pageScrollView)

    let host = BakeUIKitHost()
    host.rootView = rootContainer

    // Build a nested subtree bottom-up BEFORE attaching to pageContentView.
    let wrapper = BakeView(frame: CGRect(x: 0, y: 0, width: 390, height: 2000))
    let innerScroll = BakeScrollView(frame: CGRect(x: 20, y: 300, width: 350, height: 220))
    innerScroll.contentSize = CGSize(width: 350, height: 800)
    let stickyHeader = BakeView(frame: CGRect(x: 0, y: 120, width: 390, height: 40))
    let innerSticky = BakeView(frame: CGRect(x: 0, y: 80, width: 350, height: 32))
    let fixedFooter = BakeView(frame: CGRect(x: 0, y: 788, width: 390, height: 56))

    // Register constraints while every view is still detached.
    host.setStickyForTesting(view: fixedFooter, edgeMask: 16)
    host.setStickyForTesting(
      view: stickyHeader,
      edgeMask: 1,
      insetTop: 0,
      flowY: 120,
      flowH: 40,
      limitY: 120,
      limitH: 600
    )
    host.setStickyForTesting(
      view: innerSticky,
      edgeMask: 1,
      insetTop: 0,
      flowY: 80,
      flowH: 32,
      limitY: 0,
      limitH: 800
    )

    // Assemble detached subtree bottom-up: fixedFooter sits inside innerScroll,
    // which must NOT prematurely capture a position: fixed view before reaching rootView.
    host.insertChild(parent: innerScroll, child: innerSticky, index: 0)
    host.insertChild(parent: innerScroll, child: fixedFooter, index: 1)
    host.insertChild(parent: wrapper, child: stickyHeader, index: 0)
    host.insertChild(parent: wrapper, child: innerScroll, index: 1)

    // Pre-scroll pageScrollView before attaching the subtree; flushPendingSticky must
    // immediately apply the current scroll offset upon attachment.
    pageScrollView.contentOffset = CGPoint(x: 0, y: 250)
    host.insertChild(parent: pageContentView, child: wrapper, index: 0)

    XCTAssertEqual(fixedFooter.bakeStickyOffset.y, 250, accuracy: 0.5)
    XCTAssertEqual(stickyHeader.bakeStickyOffset.y, 130, accuracy: 0.5)
    XCTAssertGreaterThanOrEqual(fixedFooter.layer.zPosition, 10)
    XCTAssertGreaterThanOrEqual(stickyHeader.layer.zPosition, 10)

    // Subsequent visual update with z_index == 0 must not reset zPosition below 10.
    fixedFooter.applyVisualZIndexForTesting(0)
    stickyHeader.applyVisualZIndexForTesting(0)
    XCTAssertGreaterThanOrEqual(fixedFooter.layer.zPosition, 10)
    XCTAssertGreaterThanOrEqual(stickyHeader.layer.zPosition, 10)

    // Scrolling innerScroll updates innerSticky (nearest scroller) without moving fixedFooter.
    innerScroll.contentOffset = CGPoint(x: 0, y: 140)
    innerScroll.scrollViewDidScroll(innerScroll)
    XCTAssertEqual(innerSticky.bakeStickyOffset.y, 60, accuracy: 0.5)
    XCTAssertEqual(fixedFooter.bakeStickyOffset.y, 250, accuracy: 0.5)

    // adjustedContentInset must be included in effective scroll offset for fixed/sticky views.
    pageScrollView.contentInset = UIEdgeInsets(top: 60, left: 0, bottom: 34, right: 0)
    pageScrollView.contentOffset = CGPoint(x: 0, y: 140)
    pageScrollView.applyStickyOffsets()
    XCTAssertEqual(fixedFooter.bakeStickyOffset.y, 200, accuracy: 0.5)
    XCTAssertEqual(stickyHeader.bakeStickyOffset.y, 80, accuracy: 0.5)
  }

  func testBakeTextHalfLeadingVerticalAlignmentAndNoDoubleInset() throws {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: 150, height: 28))
    label.textAlignment = .center
    label.applyTextForTesting("Fixed in the card", fontSize: 13, lineHeight: 28)

    let font = try XCTUnwrap(label.font)
    let expectedHalfLeading = (28.0 - font.lineHeight) * 0.5
    XCTAssertGreaterThan(expectedHalfLeading, 4.0)

    let drawRect = label.effectiveDrawTextRect(for: label.bounds)
    XCTAssertEqual(drawRect.origin.y, -expectedHalfLeading, accuracy: 0.25)
    XCTAssertEqual(drawRect.size.height, 28.0, accuracy: 0.25)

    // Render into a 1x bitmap and verify glyph ink is vertically centered inside the 28pt box.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = false
    let renderer = UIGraphicsImageRenderer(size: label.bounds.size, format: format)
    let img = renderer.image { _ in
      label.draw(label.bounds)
    }
    let cgImg = try XCTUnwrap(img.cgImage)
    let w = cgImg.width
    let h = cgImg.height
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let ctx = try XCTUnwrap(
      CGContext(
        data: &pixels,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    )
    ctx.draw(cgImg, in: CGRect(x: 0, y: 0, width: w, height: h))
    var minY = h
    var maxY = -1
    for y in 0..<h {
      for x in 0..<w {
        if pixels[(y * w + x) * 4 + 3] > 16 {
          if y < minY { minY = y }
          if y > maxY { maxY = y }
        }
      }
    }
    XCTAssertLessThan(minY, maxY, "Expected rendered glyphs inside BakeText")
    let inkMidY = (CGFloat(minY) + CGFloat(maxY)) * 0.5
    XCTAssertEqual(inkMidY, 14.0, accuracy: 2.5, "Glyphs should be vertically centered via CSS half-leading")

    // With contentInsets, drawText must not double-apply insets when UILabel calls textRect internally.
    let padded = BakeText(frame: CGRect(x: 0, y: 0, width: 100, height: 40))
    padded.textAlignment = .center
    let insets = UIEdgeInsets(top: 6, left: 20, bottom: 6, right: 20)
    padded.applyTextForTesting("Hi", fontSize: 13, lineHeight: 28, insets: insets)
    let paddedDrawRect = padded.effectiveDrawTextRect(for: padded.bounds)
    XCTAssertEqual(paddedDrawRect.origin.x, 20.0, accuracy: 0.25)
    XCTAssertEqual(paddedDrawRect.size.width, 60.0, accuracy: 0.25)
    XCTAssertEqual(paddedDrawRect.origin.y, 6.0 - expectedHalfLeading, accuracy: 0.25)
    XCTAssertEqual(paddedDrawRect.size.height, 28.0, accuracy: 0.25)

    // Double-insetting left/right (20*2 = 40 each side -> 20pt left) on a 56pt-wide label would collapse
    // width to negative/zero and produce empty ink; single inset leaves 16pt and renders cleanly.
    let narrow = BakeText(frame: CGRect(x: 0, y: 0, width: 56, height: 40))
    narrow.textAlignment = .center
    narrow.applyTextForTesting("Hi", fontSize: 13, lineHeight: 28, insets: insets)
    let narrowImg = UIGraphicsImageRenderer(size: narrow.bounds.size, format: format).image { _ in
      narrow.draw(narrow.bounds)
    }
    let narrowCg = try XCTUnwrap(narrowImg.cgImage)
    var narrowPixels = [UInt8](repeating: 0, count: narrowCg.width * narrowCg.height * 4)
    let narrowCtx = try XCTUnwrap(
      CGContext(
        data: &narrowPixels,
        width: narrowCg.width,
        height: narrowCg.height,
        bitsPerComponent: 8,
        bytesPerRow: narrowCg.width * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    )
    narrowCtx.draw(narrowCg, in: CGRect(x: 0, y: 0, width: narrowCg.width, height: narrowCg.height))
    let nonEmptyInk = stride(from: 3, to: narrowPixels.count, by: 4).contains { narrowPixels[$0] > 16 }
    XCTAssertTrue(nonEmptyInk, "contentInsets must not be double-applied during drawText")
  }

  func testFindFixedFullViewportScrimColorDetectsBgBlack10() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let container = UIView(frame: root.bounds)
    let scrim = UIView(frame: root.bounds)
    scrim.bakeIsFixedPosition = true
    scrim.backgroundColor = UIColor(red: 0, green: 0, blue: 0, alpha: 0.10)
    container.addSubview(scrim)

    let detected = try XCTUnwrap(
      root.findFixedFullViewportScrimColor(in: container),
      "Expected bg-black/10 (alpha 0.10) fixed full-viewport scrim to be detected"
    )
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    XCTAssertTrue(detected.getRed(&r, green: &g, blue: &b, alpha: &a))
    XCTAssertEqual(a, 0.10, accuracy: 0.01)

    // Alpha below 0.05 floor must be ignored.
    scrim.backgroundColor = UIColor(red: 0, green: 0, blue: 0, alpha: 0.02)
    XCTAssertNil(root.findFixedFullViewportScrimColor(in: container))

    // Opaque alpha above 0.95 ceiling must be ignored.
    scrim.backgroundColor = UIColor(red: 0, green: 0, blue: 0, alpha: 1.0)
    XCTAssertNil(root.findFixedFullViewportScrimColor(in: container))

    root.destroy()
  }

  func testBakeTabBarViewDiffsItemsInPlaceAndResolvesSymbolsSynchronously() throws {
    let tabBarView = BakeTabBarView(frame: CGRect(x: 0, y: 0, width: 390, height: 84))
    let payload1 = """
    {"selected":"shop","items":[
      {"id":"shop","label":"Shop","systemImage":"house"},
      {"id":"browse","label":"Browse","systemImage":"magnifyingglass"},
      {"id":"orders","label":"Orders","systemImage":"shippingbox"}
    ]}
    """
    tabBarView.applyPayload(payload1)

    let uiTabBar = try XCTUnwrap(tabBarView.subviews.first as? UITabBar)
    let items1 = try XCTUnwrap(uiTabBar.items)
    XCTAssertEqual(items1.count, 3)
    XCTAssertTrue(uiTabBar.selectedItem === items1[0])
    XCTAssertNotNil(items1[0].image, "SF Symbol should resolve synchronously on @MainActor")

    let payload2 = """
    {"selected":"orders","items":[
      {"id":"shop","label":"Shop","systemImage":"house"},
      {"id":"browse","label":"Browse","systemImage":"magnifyingglass"},
      {"id":"orders","label":"Orders","systemImage":"shippingbox","badge":2}
    ]}
    """
    tabBarView.applyPayload(payload2)

    let items2 = try XCTUnwrap(uiTabBar.items)
    XCTAssertEqual(items2.count, 3)
    XCTAssertTrue(items1[0] === items2[0], "Unchanged tab IDs must reuse existing UITabBarItem instances")
    XCTAssertTrue(items1[1] === items2[1])
    XCTAssertTrue(items1[2] === items2[2])
    XCTAssertTrue(uiTabBar.selectedItem === items2[2])
    XCTAssertEqual(items2[2].badgeValue, "2")
  }

  func testHoistedDrawerStaysDockedBelowNavigationChrome() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
    let drawer = BakeView(frame: CGRect(x: 0, y: 436, width: 402, height: 322))
    drawer.bakeIsFixedPosition = true
    drawer.accessibilityViewIsModal = true
    for height in [874, 854] {
      let offset = root.computeFixedHoistedOriginOffset(
        for: drawer, originalParent: nil, rootOrigin: CGPoint(x: 0, y: 116),
        hostHeight: CGFloat(height), allowLandscapeBottomAdjustment: true
      )
      XCTAssertEqual(drawer.frame.maxY + offset.y, CGFloat(height))
    }
  }

  func testHoistedOriginOffsetAppliedOnSetFrameAndRemoveChildHandlesHoistedView() {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    defer { withExtendedLifetime(host) {} }

    let origParent = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 740))
    let overlayHost = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))

    let scrim = BakeView(frame: overlayHost.bounds)
    scrim.bakeIsFixedPosition = true
    scrim.bakeIsHoistedOverlay = true
    scrim.bakeHoistedOriginOffset = nil
    overlayHost.addSubview(scrim)

    let dialog = BakeView(frame: .zero)
    dialog.bakeIsFixedPosition = true
    dialog.bakeIsHoistedOverlay = true
    dialog.bakeHoistedOriginOffset = CGPoint(x: 0, y: 104)
    overlayHost.addSubview(dialog)

    // Leaf scrim keeps full overlayHost bounds even when bake-core sends page-sized frame.
    let scrimPtr = Unmanaged.passUnretained(scrim).toOpaque()
    cb.set_frame?(cb.ctx, scrimPtr, 0, 0, 390, 740)
    XCTAssertEqual(scrim.bakeLayoutFrame, CGRect(x: 0, y: 0, width: 390, height: 740))
    XCTAssertEqual(scrim.frame, overlayHost.bounds)

    // Hoisted foreground dialog applies bakeHoistedOriginOffset automatically on set_frame.
    let dialogPtr = Unmanaged.passUnretained(dialog).toOpaque()
    cb.set_frame?(cb.ctx, dialogPtr, 24, 180, 342, 220)
    XCTAssertEqual(dialog.bakeLayoutFrame, CGRect(x: 24, y: 180, width: 342, height: 220))
    XCTAssertEqual(dialog.frame, CGRect(x: 24, y: 284, width: 342, height: 220))

    // removeChild cleanly detaches a hoisted view even when superview !== origParent.
    host.removeChild(parent: origParent, child: dialog)
    XCTAssertNil(dialog.superview)
    XCTAssertFalse(dialog.bakeIsHoistedOverlay)
    XCTAssertNil(dialog.bakeHoistedOriginOffset)
    XCTAssertFalse(dialog.bakeIsFixedPosition)
  }

  func testBakeSheetViewControllerAvoidsNestedScrollForScrollViewContent() {
    let sheetVC = BakeSheetViewController()
    let plainContent = BakeView(frame: CGRect(x: 0, y: 0, width: 390, height: 260))
    sheetVC.attach(view: plainContent, frame: plainContent.frame)
    XCTAssertTrue(plainContent.superview is UIScrollView, "Non-scroll sheet content should attach inside scrollContainer")

    let scrollSheetVC = BakeSheetViewController()
    let scrollContent = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 390, height: 400))
    scrollContent.contentSize = CGSize(width: 390, height: 900)
    scrollSheetVC.attach(view: scrollContent, frame: scrollContent.frame)
    XCTAssertTrue(scrollContent.superview === scrollSheetVC.view, "UIScrollView sheet content must attach directly to avoid nested scrolling")
  }

  func testBakeSheetViewControllerCapturesSnapshotOnAppearAndFreezesForDismiss() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let sheetVC = BakeSheetViewController()
    let content = BakeView(frame: CGRect(x: 0, y: 0, width: 390, height: 280))
    content.backgroundColor = .systemBlue
    sheetVC.attach(view: content, frame: content.frame)

    // Attach to window and simulate presentation completion (viewDidAppear).
    window.rootViewController = sheetVC
    window.makeKeyAndVisible()
    sheetVC.view.frame = CGRect(x: 0, y: 0, width: 390, height: 320)
    sheetVC.view.layoutIfNeeded()
    sheetVC.viewDidAppear(false)

    // Mutate/clear live sheet content as happens when JS sets `product = null` on close.
    content.subviews.forEach { $0.removeFromSuperview() }
    content.backgroundColor = .clear

    XCTAssertTrue(sheetVC.freezeForDismiss(), "freezeForDismiss must succeed after viewDidAppear captured the open sheet snapshot")
    XCTAssertTrue(content.isHidden, "live mutated content must be hidden once frozen snapshot is swapped in")
  }

  func testSafeAreaHorizontalProtectionDefaultAndOptIn() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    vc.view.frame = window.bounds
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    vc.view.layoutIfNeeded()
    root.layoutIfNeeded()

    let baseSafe = root.safeAreaInsets
    let baseWidth = root.pageScrollViewForTesting.frame.width

    // Simulate iPhone Duo right v-bar (44pt) + bottom home indicator (34pt).
    vc.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: 34, right: 44)
    vc.view.setNeedsLayout()
    vc.view.layoutIfNeeded()
    root.layoutIfNeeded()

    let appliedSafe = root.safeAreaInsets
    XCTAssertEqual(appliedSafe.right, baseSafe.right + 44, accuracy: 0.5)
    XCTAssertEqual(appliedSafe.bottom, baseSafe.bottom + 34, accuracy: 0.5)

    // Default (`ignoresSafeArea == false`): pageScrollView shrinks by the 44pt side bar, but the
    // page runs to the bottom edge as a page does in mobile Safari (full bleed under the home
    // indicator). CSS env(safe-area-inset-*) is zero on the sides the host insets, and the bottom
    // inset is the home indicator's, so env(safe-area-inset-bottom) / <SafeAreaView> clear it.
    XCTAssertFalse(root.ignoresSafeArea)
    XCTAssertEqual(root.pageScrollViewForTesting.frame.width, baseWidth - 44, accuracy: 0.5)
    XCTAssertEqual(root.pageScrollViewForTesting.frame.height, root.bounds.height - appliedSafe.top, accuracy: 0.5)
    XCTAssertEqual(root.pageScrollViewForTesting.frame.maxY, root.bounds.height, accuracy: 0.5)
    XCTAssertEqual(root.viewportSizeForTesting.width, root.bounds.width - appliedSafe.left - appliedSafe.right, accuracy: 0.5)
    XCTAssertEqual(root.viewportSizeForTesting.height, root.bounds.height - appliedSafe.top, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.top, 0, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.right, 0, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.bottom, appliedSafe.bottom, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.left, 0, accuracy: 0.5)

    // Opt-in edge-to-edge (`ignoresSafeArea == true`): expands to full bounds and pushes
    // safe-area insets to CSS env(safe-area-inset-*).
    root.ignoresSafeArea = true
    root.layoutIfNeeded()

    XCTAssertEqual(root.pageScrollViewForTesting.frame.width, root.bounds.width, accuracy: 0.5)
    XCTAssertEqual(root.pageScrollViewForTesting.frame.height, root.bounds.height, accuracy: 0.5)
    XCTAssertEqual(root.viewportSizeForTesting.width, root.bounds.width, accuracy: 0.5)
    XCTAssertEqual(root.viewportSizeForTesting.height, root.bounds.height, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.right, appliedSafe.right, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.bottom, appliedSafe.bottom, accuracy: 0.5)
    XCTAssertGreaterThanOrEqual(root.lastReportedCssSafeInsetsForTesting.right, 44.0)
    XCTAssertGreaterThanOrEqual(root.lastReportedCssSafeInsetsForTesting.bottom, 34.0)

    // Toggling back restores safe-area framing on the sides; the bottom stays full bleed.
    root.ignoresSafeArea = false
    root.layoutIfNeeded()
    XCTAssertEqual(root.pageScrollViewForTesting.frame.width, baseWidth - 44, accuracy: 0.5)
    XCTAssertEqual(root.pageScrollViewForTesting.frame.maxY, root.bounds.height, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.right, 0, accuracy: 0.5)
    XCTAssertEqual(root.lastReportedCssSafeInsetsForTesting.bottom, appliedSafe.bottom, accuracy: 0.5)

    root.destroy()
  }

  /// A screen drawn edge to edge that hides the bar (`<Header hidden />`, tests/safe-area): the
  /// page starts at the top edge and env(safe-area-inset-*) is the only inset, so the scroll view
  /// adds none of its own (it pushed the page down by the status bar, and the composer at the
  /// bottom of a 100vh page off the screen).
  func testHiddenHeaderOnEdgeToEdgeScreenAddsNoScrollInset() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let screenVC = UIViewController()
    let nav = UINavigationController(rootViewController: screenVC)
    let root = BakeNativeRootView(frame: screenVC.view.bounds)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    root.ignoresSafeArea = true
    screenVC.view.addSubview(root)
    screenVC.additionalSafeAreaInsets = UIEdgeInsets(top: 47, left: 0, bottom: 34, right: 0)
    window.rootViewController = nav
    window.makeKeyAndVisible()
    nav.view.layoutIfNeeded()
    root.layoutIfNeeded()

    let header = BakeHeaderView(frame: CGRect(x: 0, y: 0, width: 390, height: 0))
    header.applyPayload(#"{"title":"Safe area","hidden":true}"#)
    root.pageContentViewForTesting.addSubview(header)
    root.syncHeaderChromeForTesting()
    nav.view.layoutIfNeeded()
    root.layoutIfNeeded()

    XCTAssertTrue(nav.isNavigationBarHidden)
    let sv = root.pageScrollViewForTesting
    XCTAssertEqual(sv.frame.minY, 0, accuracy: 0.5)
    XCTAssertEqual(sv.adjustedContentInset.top, 0, accuracy: 0.5, "env(safe-area-inset-top) is the page's only top inset")
    XCTAssertEqual(sv.adjustedContentInset.bottom, 0, accuracy: 0.5, "env(safe-area-inset-bottom) is the page's only bottom inset")

    // A visible bar over a screen that keeps its safe area: the page scrolls under the bar (the
    // top is adjusted for it), and the bottom is still the page's own.
    root.ignoresSafeArea = false
    header.applyPayload(#"{"title":"Safe area","hidden":false}"#)
    root.syncHeaderChromeForTesting()
    nav.view.layoutIfNeeded()
    root.layoutIfNeeded()
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertGreaterThan(sv.adjustedContentInset.top, 47)
    XCTAssertEqual(sv.adjustedContentInset.bottom, 0, accuracy: 0.5)
    XCTAssertEqual(sv.frame.maxY, root.bounds.height, accuracy: 0.5)
    root.destroy()
  }

  func testDarkPageBackgroundDoesNotLeakToHostOrCatalogVC() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let catalogVC = UIViewController()
    catalogVC.title = "Brownfield"
    let catalogAppearance = UINavigationBarAppearance()
    catalogAppearance.configureWithDefaultBackground()
    catalogVC.navigationItem.standardAppearance = catalogAppearance
    catalogVC.navigationItem.scrollEdgeAppearance = catalogAppearance
    let storedCatalogAppearance = catalogVC.navigationItem.standardAppearance

    let nav = UINavigationController(rootViewController: catalogVC)
    let initialTint = UIColor.systemIndigo
    nav.navigationBar.tintColor = initialTint

    let screenVC = UIViewController()
    screenVC.title = "Markets"
    screenVC.view.backgroundColor = .systemBackground
    let root = BakeNativeRootView(frame: screenVC.view.bounds)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    var chromeStyleCallbackCount = 0
    root.onPreferredChromeStyleChanged = {
      chromeStyleCallbackCount += 1
    }
    screenVC.view.addSubview(root)

    window.rootViewController = nav
    window.makeKeyAndVisible()
    nav.pushViewController(screenVC, animated: false)
    nav.view.layoutIfNeeded()
    screenVC.view.layoutIfNeeded()
    root.layoutIfNeeded()

    // Mount a full-viewport dark page background (#0b0e14) inside pageContentView.
    let darkColor = UIColor(red: 11.0 / 255.0, green: 14.0 / 255.0, blue: 20.0 / 255.0, alpha: 1.0)
    XCTAssertGreaterThan(root.viewportSizeForTesting.width, 0)
    XCTAssertGreaterThan(root.viewportSizeForTesting.height, 0)
    let darkPage = UIView(frame: CGRect(origin: .zero, size: root.viewportSizeForTesting))
    darkPage.backgroundColor = darkColor
    root.pageContentViewForTesting.addSubview(darkPage)

    // 1. Default (`syncsHostSystemChrome == false`): full-screen dark page sets per-VC
    // `overrideUserInterfaceStyle = .dark`, transparent `scrollEdgeAppearance`, and default
    // translucent `standardAppearance` / `compactAppearance` (never an opaque flat rectangle).
    // Catalog VC, shared nav bar tint, and host view background remain completely untouched.
    XCTAssertFalse(root.syncsHostSystemChrome)
    root.syncSystemBarsForTesting()

    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .dark)
    XCTAssertEqual(catalogVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)
    XCTAssertEqual(catalogVC.navigationItem.standardAppearance, catalogAppearance)
    XCTAssertTrue(catalogVC.navigationItem.standardAppearance === storedCatalogAppearance)
    let scrollEdge = try XCTUnwrap(screenVC.navigationItem.scrollEdgeAppearance, "scrollEdgeAppearance must be set for dark page")
    XCTAssertNil(scrollEdge.backgroundColor, "scrollEdgeAppearance must be transparent (not opaque)")
    XCTAssertNil(scrollEdge.backgroundEffect, "scrollEdgeAppearance must have no opaque/blur effect")
    XCTAssertTrue(scrollEdge.shadowColor == nil || scrollEdge.shadowColor == .clear, "scrollEdgeAppearance must have no shadow")
    XCTAssertEqual(scrollEdge.titleTextAttributes[.foregroundColor] as? UIColor, .white)
    let defaultRef = UINavigationBarAppearance()
    defaultRef.configureWithDefaultBackground()
    let standard = try XCTUnwrap(screenVC.navigationItem.standardAppearance, "standardAppearance must be set for dark page")
    XCTAssertNil(standard.backgroundColor, "standardAppearance must use default translucent material, not opaque darkColor")
    XCTAssertEqual(standard.backgroundEffect, defaultRef.backgroundEffect, "standardAppearance must match UIKit default material")
    XCTAssertEqual(standard.shadowColor, defaultRef.shadowColor, "standardAppearance must match UIKit default shadow")
    XCTAssertFalse(standard === scrollEdge, "standardAppearance and scrollEdgeAppearance must be distinct")
    XCTAssertEqual(standard.titleTextAttributes[.foregroundColor] as? UIColor, .white)
    let compact = try XCTUnwrap(screenVC.navigationItem.compactAppearance, "compactAppearance must be set for dark page")
    XCTAssertNil(compact.backgroundColor, "compactAppearance must use default translucent material")
    XCTAssertEqual(screenVC.view.backgroundColor, .systemBackground, "the host's view is the host's")

    // A root in part of a native screen is not the screen: overrideUserInterfaceStyle and bar
    // appearances restore cleanly to the host's saved values.
    let screenFrame = root.frame
    root.frame = CGRect(x: 0, y: screenFrame.midY, width: screenFrame.width, height: screenFrame.height / 2)
    root.syncSystemBarsForTesting()
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(screenVC.navigationItem.compactAppearance)
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)

    // Expanding back to full-screen restores dark chrome.
    root.frame = screenFrame
    root.layoutIfNeeded()
    root.syncSystemBarsForTesting()
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .dark)
    XCTAssertNotNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNotNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertEqual(root.backgroundColor, darkColor)
    XCTAssertEqual(root.preferredStatusBarStyle, .lightContent)
    XCTAssertGreaterThanOrEqual(chromeStyleCallbackCount, 1)

    // Switching back to a non-dark (light) page restores overrideUserInterfaceStyle and bar appearances.
    darkPage.backgroundColor = .white
    root.syncSystemBarsForTesting()
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(screenVC.navigationItem.compactAppearance)
    XCTAssertEqual(root.preferredStatusBarStyle, .darkContent)

    // Switch back to dark, then opt in (`syncsHostSystemChrome == true`):
    // nav tint and host view background sync as opted in, bar stays transparent/translucent,
    // and restoreNavigationChrome restores everything & suspends further chrome sync on commits.
    darkPage.backgroundColor = darkColor
    root.syncSystemBarsForTesting()
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .dark)

    root.syncsHostSystemChrome = true
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .dark)
    XCTAssertEqual(nav.navigationBar.tintColor, .white)
    XCTAssertEqual(screenVC.view.backgroundColor, darkColor)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance?.backgroundColor)
    XCTAssertNil(screenVC.navigationItem.standardAppearance?.backgroundColor)
    XCTAssertEqual(catalogVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(catalogVC.navigationItem.standardAppearance, catalogAppearance)
    XCTAssertTrue(catalogVC.navigationItem.standardAppearance === storedCatalogAppearance)

    root.restoreNavigationChrome(animated: false)
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)
    XCTAssertEqual(screenVC.view.backgroundColor, .systemBackground)
    XCTAssertNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(screenVC.navigationItem.compactAppearance)

    // Subsequent commit (e.g. 100ms timer tick mid-pop) must NOT re-apply chrome.
    root.simulateCommitForTesting()
    root.syncSystemBarsForTesting()
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)
    XCTAssertNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .unspecified)

    root.destroy()
  }

  /// Minimal binary `.baked` payload with an embedded stylesheet so `bake_native_doc_root_bg_argb(doc)`
  /// resolves synchronously on frame 0 before Hermes boots.
  private func makeBakedDarkFrame(css: String, bundleBytes: Data, w: Float = 390, h: Float = 844) -> Data {
    func align4(_ n: Int) -> Int { (n + 3) & ~3 }
    func fnv1a64(_ data: Data) -> UInt64 {
      guard data.count >= 20 else { return 0 }
      var h: UInt64 = 0xcbf2_9ce4_8422_2325
      for b in data.suffix(20) {
        h ^= UInt64(b)
        h = h &* 0x0000_0100_0000_01b3
      }
      return h
    }
    let cssData = Data(css.utf8)
    let headerSize = 80
    let nodesOff = headerSize
    // Single root view node (48 bytes)
    let stylesOff = align4(nodesOff + 48)
    let floatsOff = stylesOff
    let stringsOff = floatsOff
    let cssOff = stringsOff
    let totalSize = align4(cssOff + cssData.count)

    var out = Data(count: totalSize)
    func putU16(_ off: Int, _ v: UInt16) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 2), with: $0) }
    }
    func putU32(_ off: Int, _ v: UInt32) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 4), with: $0) }
    }
    func putU64(_ off: Int, _ v: UInt64) {
      var le = v.littleEndian
      withUnsafeBytes(of: &le) { out.replaceSubrange(off..<(off + 8), with: $0) }
    }
    putU32(0, 0x4232_4E42) // BAKED_MAGIC
    putU16(4, 2)           // version = 2
    putU16(6, 0)           // flags
    putU32(8, 1)           // node_count = 1
    putU16(12, 3)          // style_schema_version = 3
    putU16(14, 3)          // kind_table_version = 3
    putU64(16, fnv1a64(bundleBytes))
    putU32(24, w.bitPattern)
    putU32(28, h.bitPattern)
    putU32(32, UInt32(nodesOff))
    putU32(36, UInt32(stylesOff))
    putU32(40, UInt32(floatsOff))
    putU32(44, 0)
    putU32(48, UInt32(stringsOff))
    putU32(52, 0)
    putU32(56, 0)
    putU32(60, UInt32(cssOff))
    putU32(64, UInt32(cssData.count))

    // Node 0: kind = 0 (view), parent = 0xFFFF_FFFF
    out[nodesOff] = 0
    putU32(nodesOff + 4, 0xFFFF_FFFF)
    if !cssData.isEmpty {
      out.replaceSubrange(cssOff..<(cssOff + cssData.count), with: cssData)
    }
    return out
  }

  /// Frame 0 from `.baked` (`holdHydration == true`, Hermes not started) with dark root CSS must
  /// immediately apply per-VC `.dark` style + transparent `scrollEdgeAppearance` + default
  /// translucent `standardAppearance`, isolate catalog VC, handle external `<Header>` variants,
  /// and restore cleanly on detach (`removeFromSuperview()`).
  func testBakedFrame0DarkPageTransparentNavBarAndRestoreOnDetach() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let catalogVC = UIViewController()
    catalogVC.title = "Brownfield"
    let catalogAppearance = UINavigationBarAppearance()
    catalogAppearance.configureWithDefaultBackground()
    catalogVC.navigationItem.standardAppearance = catalogAppearance
    catalogVC.navigationItem.scrollEdgeAppearance = catalogAppearance
    let storedCatalogAppearance = catalogVC.navigationItem.standardAppearance

    let nav = UINavigationController(rootViewController: catalogVC)
    let initialTint = UIColor.systemTeal
    nav.navigationBar.tintColor = initialTint

    let screenVC = UIViewController()
    screenVC.title = "StressTest"
    screenVC.view.backgroundColor = .systemBackground
    screenVC.overrideUserInterfaceStyle = .light
    let root = BakeNativeRootView()
    root.translatesAutoresizingMaskIntoConstraints = false
    root.holdHydration = true
    screenVC.view.addSubview(root)
    NSLayoutConstraint.activate([
      root.topAnchor.constraint(equalTo: screenVC.view.topAnchor),
      root.leadingAnchor.constraint(equalTo: screenVC.view.leadingAnchor),
      root.trailingAnchor.constraint(equalTo: screenVC.view.trailingAnchor),
      root.bottomAnchor.constraint(equalTo: screenVC.view.bottomAnchor),
    ])

    window.rootViewController = nav
    window.makeKeyAndVisible()
    nav.pushViewController(screenVC, animated: false)
    nav.view.layoutIfNeeded()
    screenVC.view.layoutIfNeeded()
    root.layoutIfNeeded()

    let bundle = Data("// placeholder bundle for frame-0 baked test 1234567890".utf8)
    let baked = makeBakedDarkFrame(css: "html, body { background-color: #0b0e14; }", bundleBytes: bundle)
    root.loadBundle(baked: baked, bundle: bundle, initialSize: root.bounds.size, deferHermes: true)

    XCTAssertTrue(root.metrics.bakedLoaded, "Frame 0 must load from .baked")
    XCTAssertFalse(root.isHydrated, "Hermes must still be held on frame 0")

    let darkColor = UIColor(red: 11.0 / 255.0, green: 14.0 / 255.0, blue: 20.0 / 255.0, alpha: 1.0)
    XCTAssertEqual(root.backgroundColor, darkColor, "rootView paints frame-0 .baked background edge-to-edge")
    XCTAssertEqual(root.frame.minY, 0, accuracy: 0.5)
    XCTAssertEqual(
      root.pageScrollViewForTesting.frame.minY,
      root.safeAreaInsets.top,
      accuracy: 0.5,
      "Page content stays inset below the navigation bar"
    )

    // Per-VC dark style + transparent scrollEdge + default translucent standard/compact
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .dark)
    let defaultRef = UINavigationBarAppearance()
    defaultRef.configureWithDefaultBackground()
    let edge = try XCTUnwrap(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(edge.backgroundColor)
    XCTAssertNil(edge.backgroundEffect)
    XCTAssertTrue(edge.shadowColor == nil || edge.shadowColor == .clear)
    XCTAssertEqual(edge.titleTextAttributes[.foregroundColor] as? UIColor, .white)

    let std = try XCTUnwrap(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(std.backgroundColor)
    XCTAssertEqual(std.backgroundEffect, defaultRef.backgroundEffect)
    XCTAssertEqual(std.shadowColor, defaultRef.shadowColor)
    XCTAssertFalse(std === edge)
    XCTAssertEqual(std.titleTextAttributes[.foregroundColor] as? UIColor, .white)

    let compact = try XCTUnwrap(screenVC.navigationItem.compactAppearance)
    XCTAssertNil(compact.backgroundColor)
    XCTAssertEqual(compact.backgroundEffect, defaultRef.backgroundEffect)

    // Zero leakage to catalog VC, nav bar tint, or screenVC.view.backgroundColor
    XCTAssertEqual(catalogVC.overrideUserInterfaceStyle, .unspecified)
    XCTAssertTrue(catalogVC.navigationItem.standardAppearance === storedCatalogAppearance)
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)
    XCTAssertEqual(screenVC.view.backgroundColor, .systemBackground)

    // External <Header> without explicit backgroundColor on a dark page uses the same
    // transparent scrollEdge + default translucent standard/compact appearances.
    let header = BakeHeaderView(frame: CGRect(x: 0, y: 0, width: 390, height: 0))
    header.applyPayload(#"{"title":"Market Showcase"}"#)
    root.pageContentViewForTesting.addSubview(header)
    root.syncHeaderChromeForTesting()

    let hdrEdge = try XCTUnwrap(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(hdrEdge.backgroundColor)
    XCTAssertNil(hdrEdge.backgroundEffect)
    XCTAssertTrue(hdrEdge.shadowColor == nil || hdrEdge.shadowColor == .clear)
    XCTAssertEqual(hdrEdge.titleTextAttributes[.foregroundColor] as? UIColor, .white)
    let hdrStd = try XCTUnwrap(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(hdrStd.backgroundColor)
    XCTAssertEqual(hdrStd.backgroundEffect, defaultRef.backgroundEffect)
    XCTAssertEqual(hdrStd.shadowColor, defaultRef.shadowColor)
    XCTAssertFalse(hdrStd === hdrEdge)
    XCTAssertEqual(hdrStd.titleTextAttributes[.foregroundColor] as? UIColor, .white)

    // Explicit <Header backgroundColor="#112233" /> is still honored.
    header.applyPayload(##"{"title":"Market Showcase","backgroundColor":"#112233"}"##)
    root.syncHeaderChromeForTesting()
    let explicitBg = UIColor(red: 0x11 / 255.0, green: 0x22 / 255.0, blue: 0x33 / 255.0, alpha: 1.0)
    XCTAssertEqual(screenVC.navigationItem.standardAppearance?.backgroundColor, explicitBg)
    XCTAssertEqual(screenVC.navigationItem.scrollEdgeAppearance?.backgroundColor, explicitBg)

    // Explicit <Header transparent /> is still honored.
    header.applyPayload(#"{"title":"Market Showcase","transparent":true}"#)
    root.syncHeaderChromeForTesting()
    XCTAssertNil(screenVC.navigationItem.standardAppearance?.backgroundColor)
    XCTAssertNil(screenVC.navigationItem.standardAppearance?.backgroundEffect)

    // Explicit <Header hidden /> is still honored.
    header.applyPayload(#"{"title":"Market Showcase","hidden":true}"#)
    root.syncHeaderChromeForTesting()
    XCTAssertTrue(nav.isNavigationBarHidden)

    // Unmount <Header> -> restores nav visibility and dark page bar appearances.
    header.removeFromSuperview()
    root.syncHeaderChromeForTesting()
    XCTAssertFalse(nav.isNavigationBarHidden)

    // Detaching rootView from screenVC.view restores saved overrideUserInterfaceStyle (.light)
    // and navigationItem appearances cleanly without even calling destroy().
    root.removeFromSuperview()
    XCTAssertEqual(screenVC.overrideUserInterfaceStyle, .light, "Saved prior overrideUserInterfaceStyle must be restored on detach")
    XCTAssertNil(screenVC.navigationItem.standardAppearance)
    XCTAssertNil(screenVC.navigationItem.scrollEdgeAppearance)
    XCTAssertNil(screenVC.navigationItem.compactAppearance)
    XCTAssertEqual(nav.navigationBar.tintColor, initialTint)

    root.destroy()
  }

  /// The text measure is Chromium's (fractional, BakeTextMeasure) and the core snaps the box to
  /// device px, so a label can be a fraction of a px narrower than its text: it still draws the
  /// whole text on one line (no wrap, no ellipsis).
  func testBakeTextDrawsItsMeasuredTextInABoxSnappedNarrower() throws {
    let probe = BakeText(frame: .zero)
    probe.applyTextForTesting("Enabled", fontSize: 14, lineHeight: 0)
    let font = try XCTUnwrap(probe.font)
    let attr = CFAttributedStringCreate(nil, "Enabled" as CFString, [kCTFontAttributeName: font as CTFont] as CFDictionary)!
    let advance = BakeTextMeasure.advance(CTLineCreateWithAttributedString(attr))
    let measured = BakeTextMeasure.width(advance: advance, scale: 3)
    let snapped = CGFloat((measured * 3).rounded(.down) / 3)
    XCTAssertLessThan(Double(snapped), advance, "the snapped box is narrower than the text")
    let line = CGFloat(BakeTextMeasure.lineHeight(font as CTFont, scale: 3))
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: snapped, height: line))
    label.applyTextForTesting("Enabled", fontSize: 14, lineHeight: 0)
    XCTAssertGreaterThanOrEqual(Double(label.effectiveDrawTextRect(for: label.bounds).width), advance)
    let text = label.textRect(forBounds: label.bounds, limitedToNumberOfLines: 0)
    XCTAssertLessThan(text.height, font.lineHeight * 1.5, "one line")
    XCTAssertGreaterThanOrEqual(Double(text.width), advance - 0.01, "not truncated")
  }
}
#endif
