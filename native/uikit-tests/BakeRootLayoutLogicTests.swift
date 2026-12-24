import CoreGraphics
import Foundation
import XCTest

@testable import BakeNativeKit

final class BakeRootLayoutLogicTests: XCTestCase {
  // MARK: - Safe-Area Insets & Safe-Frame Derivation

  func testInsetsEqualityUsesHalfPointTolerance() {
    let a = BakeRootInsets(top: 59, left: 0, bottom: 34, right: 0)
    let near = BakeRootInsets(top: 59.49, left: 0.5, bottom: 33.51, right: 0)
    let far = BakeRootInsets(top: 59.6, left: 0, bottom: 34, right: 0)

    XCTAssertTrue(BakeRootInsets.insetsEqual(a, near))
    XCTAssertTrue(BakeRootInsets.insetsEqual(a, near))
    XCTAssertFalse(BakeRootInsets.insetsEqual(a, far))
    XCTAssertTrue(BakeRootInsets.insetsEqual(a, far, tolerance: 1.0))
  }

  func testEffectiveLayoutSafeInsetsHandlesFitsContentIgnoresAndExternalHeader() {
    let device = BakeRootInsets(top: 59, left: 12, bottom: 34, right: 12)

    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveLayoutSafeInsets(
        fitsContent: true,
        ignoresSafeArea: false,
        isHostingExternalHeader: false,
        safeAreaInsets: device
      ),
      .zero
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveLayoutSafeInsets(
        fitsContent: false,
        ignoresSafeArea: true,
        isHostingExternalHeader: false,
        safeAreaInsets: device
      ),
      .zero
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveLayoutSafeInsets(
        fitsContent: false,
        ignoresSafeArea: false,
        isHostingExternalHeader: false,
        safeAreaInsets: device
      ),
      BakeRootInsets(top: 59, left: 12, bottom: 0, right: 12)
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveLayoutSafeInsets(
        fitsContent: false,
        ignoresSafeArea: false,
        isHostingExternalHeader: true,
        safeAreaInsets: device
      ),
      BakeRootInsets(top: 0, left: 12, bottom: 0, right: 12)
    )
  }

  func testCssSafeInsetsClearsBottomWhenTabBarVisible() {
    let device = BakeRootInsets(top: 59, left: 44, bottom: 34, right: 44)

    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: true,
        hasVisibleTabBar: true,
        safeAreaInsets: device
      ),
      device
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: false,
        hasVisibleTabBar: false,
        safeAreaInsets: device
      ),
      BakeRootInsets(top: 0, left: 0, bottom: 34, right: 0)
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: false,
        hasVisibleTabBar: true,
        safeAreaInsets: device
      ),
      .zero
    )
  }

  func testEffectiveSafeFrameClampsToNonNegativeDimensions() {
    let normal = BakeRootLayoutLogic.effectiveSafeFrame(
      boundsSize: CGSize(width: 390, height: 844),
      insets: BakeRootInsets(top: 59, left: 0, bottom: 0, right: 0)
    )
    XCTAssertEqual(normal, CGRect(x: 0, y: 59, width: 390, height: 785))

    let clamped = BakeRootLayoutLogic.effectiveSafeFrame(
      boundsSize: CGSize(width: 40, height: 30),
      insets: BakeRootInsets(top: 59, left: 30, bottom: 20, right: 30)
    )
    XCTAssertEqual(clamped, CGRect(x: 30, y: 59, width: 0, height: 0))
  }

  func testInitialAndEffectiveViewportSizeCalculations() {
    let insets = BakeRootInsets(top: 59, left: 0, bottom: 0, right: 0)
    let standard = BakeRootLayoutLogic.initialViewportSize(
      rawSize: CGSize(width: 390, height: 844),
      effectiveInsets: insets,
      fitsContent: false,
      screenHeight: 844
    )
    XCTAssertEqual(standard, CGSize(width: 390, height: 785))

    let collapsedFitsContent = BakeRootLayoutLogic.initialViewportSize(
      rawSize: CGSize(width: 390, height: 1),
      effectiveInsets: .zero,
      fitsContent: true,
      screenHeight: 932
    )
    XCTAssertEqual(collapsedFitsContent, CGSize(width: 390, height: 932))

    let withTabBar = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: 785,
      fitsContent: false,
      screenHeight: 844,
      hasPinnedTabBarInRoot: true,
      tabBarBottomInset: 84
    )
    XCTAssertEqual(withTabBar, 701)

    // Opaque UINavigationBar subtracts adjustedTopInset from the page viewport (800 - 56 = 744).
    let opaqueBar = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: 800,
      fitsContent: false,
      screenHeight: 844,
      hasPinnedTabBarInRoot: false,
      tabBarBottomInset: 0,
      usesPageScrollView: true,
      adjustedTopInset: 56
    )
    XCTAssertEqual(opaqueBar, 744)

    // Transparent or hidden UINavigationBar leaves adjustedTopInset == 0 -> full 800pt root height.
    let transparentBar = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: 800,
      fitsContent: false,
      screenHeight: 844,
      hasPinnedTabBarInRoot: false,
      tabBarBottomInset: 0,
      usesPageScrollView: true,
      adjustedTopInset: 0
    )
    XCTAssertEqual(transparentBar, 800)

    // Opaque header + pinned tab bar subtracts each bar once (no double subtraction).
    let opaqueBarAndTabs = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: 844,
      fitsContent: false,
      screenHeight: 844,
      hasPinnedTabBarInRoot: true,
      tabBarBottomInset: 84,
      usesPageScrollView: true,
      adjustedTopInset: 98
    )
    XCTAssertEqual(opaqueBarAndTabs, 662)

    // Embedded / offset card uses its own safeFrameHeight (never the device screen height).
    let embeddedCard = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: 300,
      fitsContent: false,
      screenHeight: 844,
      hasPinnedTabBarInRoot: false,
      tabBarBottomInset: 0,
      usesPageScrollView: true,
      adjustedTopInset: 0
    )
    XCTAssertEqual(embeddedCard, 300)

    // Toggling header opaque <-> transparent updates viewportSizeChanged.
    XCTAssertTrue(
      BakeRootLayoutLogic.viewportSizeChanged(
        next: CGSize(width: 400, height: 744),
        previous: CGSize(width: 400, height: 800),
        fitsContent: false
      )
    )

    XCTAssertFalse(
      BakeRootLayoutLogic.viewportSizeChanged(
        next: CGSize(width: 390, height: 900),
        previous: CGSize(width: 390.2, height: 844),
        fitsContent: true
      )
    )
    XCTAssertTrue(
      BakeRootLayoutLogic.viewportSizeChanged(
        next: CGSize(width: 390, height: 900),
        previous: CGSize(width: 390, height: 844),
        fitsContent: false
      )
    )
  }

  func testEffectiveViewportHeightBottomInsetCasesAndScrollBottomInset() {
    // Non-scroll page ignores adjustedTopInset and keeps full safeFrameHeight.
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 785,
        fitsContent: false,
        screenHeight: 844,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: false,
        adjustedTopInset: 96
      ),
      785
    )

    // Pinned BakeNative <TabBar> (84pt) + opaque header (103pt) in 852pt root -> 665pt (no double subtraction).
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 852,
        fitsContent: false,
        screenHeight: 852,
        hasPinnedTabBarInRoot: true,
        tabBarBottomInset: 84,
        usesPageScrollView: true,
        adjustedTopInset: 103
      ),
      665
    )

    // Case (a): Hosted tab bar (tabBarHostView != nil on pushed detail screen with hidesTabBar)
    // + opaque header (103pt) -> only header is subtracted (852 - 103 = 749pt).
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 852,
        fitsContent: false,
        screenHeight: 852,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 103
      ),
      749
    )

    // Case (b): Brownfield root inside a host UITabBarController with translucent 83pt UITabBar
    // + opaque header (103pt): only the opaque header is excluded from 100vh (749pt); the
    // translucent host UITabBar stays in env(safe-area-inset-bottom) (83pt), matching UIKit/RN.
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 852,
        fitsContent: false,
        screenHeight: 852,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 103
      ),
      749
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: false,
        hasVisibleTabBar: false,
        safeAreaInsets: BakeRootInsets(top: 59, left: 0, bottom: 83, right: 0)
      ).bottom,
      83
    )

    // Case (c): No tab bar with 34pt home indicator -> 0pt subtracted at bottom (page reaches
    // bottom edge; env(safe-area-inset-bottom) exposes 34pt).
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: 852,
        fitsContent: false,
        screenHeight: 852,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 103
      ),
      749
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: false,
        hasVisibleTabBar: false,
        safeAreaInsets: BakeRootInsets(top: 59, left: 0, bottom: 34, right: 0)
      ).bottom,
      34
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.cssSafeInsets(
        ignoresSafeArea: false,
        hasVisibleTabBar: true,
        safeAreaInsets: BakeRootInsets(top: 59, left: 0, bottom: 84, right: 0)
      ).bottom,
      0
    )

    // Scroll bottom inset removes system home-indicator inset when adjustment != .never.
    XCTAssertEqual(
      BakeRootLayoutLogic.pageScrollBottomInset(
        contentInsetAdjustmentIsNever: true,
        scrollViewSafeAreaBottom: 34,
        tabBarBottomInset: 84
      ),
      84
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.pageScrollBottomInset(
        contentInsetAdjustmentIsNever: false,
        scrollViewSafeAreaBottom: 34,
        tabBarBottomInset: 84
      ),
      50
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.pageScrollBottomInset(
        contentInsetAdjustmentIsNever: false,
        scrollViewSafeAreaBottom: 34,
        tabBarBottomInset: 0
      ),
      -34
    )
  }

  // MARK: - Fixed Hoisted Origin Offset & Scrim / Dark Page Detection

  func testComputeFixedHoistedOriginOffsetAcrossScrollModalAndLandscapeOverflow() {
    // Non-modal fixed element simply adds rootOrigin + parentOffset.
    let basic = BakeRootLayoutLogic.computeFixedHoistedOriginOffset(
      rawFrame: CGRect(x: 0, y: 500, width: 390, height: 100),
      parentOffset: CGPoint(x: 8, y: 24),
      rootOrigin: CGPoint(x: 0, y: 59),
      hostHeight: 844,
      isFixedPosition: true,
      isAccessibilityModal: false,
      allowLandscapeBottomAdjustment: true
    )
    XCTAssertEqual(basic, CGPoint(x: 8, y: 83))

    // Modal fixed element overflowing shorter landscape host pulls up by min(overflow, rootOrigin.y).
    let modalOverflow = BakeRootLayoutLogic.computeFixedHoistedOriginOffset(
      rawFrame: CGRect(x: 16, y: 200, width: 358, height: 220),
      parentOffset: .zero,
      rootOrigin: CGPoint(x: 44, y: 44),
      hostHeight: 390,
      isFixedPosition: true,
      isAccessibilityModal: true,
      allowLandscapeBottomAdjustment: true
    )
    // rootOrigin.y(44) + inPageY(200) + height(220) - hostHeight(390) = 74 -> min(74, 44) = 44 -> yOffset = 0
    XCTAssertEqual(modalOverflow, CGPoint(x: 44, y: 0))

    // Partial overflow (20pt < rootOrigin.y 59pt) pulls up by exact 20pt.
    let partialOverflow = BakeRootLayoutLogic.computeFixedHoistedOriginOffset(
      rawFrame: CGRect(x: 0, y: 600, width: 390, height: 205),
      parentOffset: .zero,
      rootOrigin: CGPoint(x: 0, y: 59),
      hostHeight: 844,
      isFixedPosition: true,
      isAccessibilityModal: true,
      allowLandscapeBottomAdjustment: true
    )
    // 59 + 600 + 205 - 844 = 20 -> yOffset = 59 - 20 = 39
    XCTAssertEqual(partialOverflow, CGPoint(x: 0, y: 39))

    // Disabled landscape adjustment preserves raw offset even with overflow.
    let noAdjust = BakeRootLayoutLogic.computeFixedHoistedOriginOffset(
      rawFrame: CGRect(x: 0, y: 600, width: 390, height: 205),
      parentOffset: .zero,
      rootOrigin: CGPoint(x: 0, y: 59),
      hostHeight: 844,
      isFixedPosition: true,
      isAccessibilityModal: true,
      allowLandscapeBottomAdjustment: false
    )
    XCTAssertEqual(noAdjust, CGPoint(x: 0, y: 59))
  }

  func testDarkPageLuminanceAndScrimMetrics() {
    XCTAssertTrue(BakeRootLayoutLogic.isDarkPageColor(red: 0.05, green: 0.06, blue: 0.09))
    XCTAssertFalse(BakeRootLayoutLogic.isDarkPageColor(red: 0.96, green: 0.96, blue: 0.98))

    XCTAssertTrue(
      BakeRootLayoutLogic.isOpaquePageBackgroundCandidate(
        frameInPage: CGRect(x: 0, y: 0, width: 390, height: 785),
        viewportWidth: 390,
        viewportHeight: 785
      )
    )
    XCTAssertFalse(
      BakeRootLayoutLogic.isOpaquePageBackgroundCandidate(
        frameInPage: CGRect(x: 0, y: 40, width: 390, height: 700),
        viewportWidth: 390,
        viewportHeight: 785
      )
    )
    XCTAssertFalse(
      BakeRootLayoutLogic.isOpaquePageBackgroundCandidate(
        frameInPage: CGRect(x: 0, y: 0, width: 390, height: 785),
        viewportWidth: 0,
        viewportHeight: 785
      )
    )

    let scrim = BakeRootLayoutLogic.matchesFixedScrimMetrics(
      frame: CGRect(x: 0, y: 0, width: 390, height: 785),
      layoutFrame: .zero,
      viewportWidth: 390,
      viewportHeight: 785,
      viewAlpha: 0.5,
      allowZeroAlpha: false,
      bgRed: 0,
      bgGreen: 0,
      bgBlue: 0,
      bgAlpha: 0.6
    )
    XCTAssertNotNil(scrim)
    XCTAssertEqual(scrim?.baseAlpha ?? 0, 0.6, accuracy: 0.001)
    XCTAssertEqual(scrim?.effectiveAlpha ?? 0, 0.3, accuracy: 0.001)

    // Light-colored overlay is rejected as a dark scrim.
    XCTAssertNil(
      BakeRootLayoutLogic.matchesFixedScrimMetrics(
        frame: CGRect(x: 0, y: 0, width: 390, height: 785),
        layoutFrame: .zero,
        viewportWidth: 390,
        viewportHeight: 785,
        viewAlpha: 1.0,
        allowZeroAlpha: false,
        bgRed: 1,
        bgGreen: 1,
        bgBlue: 1,
        bgAlpha: 0.5
      )
    )

    // Font scale clamping, scroll dispatch thresholds, scrim hoist, and isScreenOf checks.
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: nil, bodyPointSize: 17.0), 1.0, accuracy: 1e-4)
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: nil, bodyPointSize: 0.0), 1.0, accuracy: 1e-4)
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: nil, bodyPointSize: 4.0), 0.5, accuracy: 1e-4)
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: nil, bodyPointSize: 1000.0), 4.0, accuracy: 1e-4)
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: 1.5, bodyPointSize: 17.0), 1.5, accuracy: 1e-4)
    XCTAssertEqual(BakeRootLayoutLogic.clampedFontScale(override: 9.0, bodyPointSize: 17.0), 4.0, accuracy: 1e-4)

    XCTAssertFalse(
      BakeRootLayoutLogic.shouldDispatchScrollEvent(
        docOffset: CGPoint(x: 0, y: 105),
        visibleHeight: 800,
        contentHeight: 1600,
        lastDispatchedX: 0,
        lastDispatchedY: 100,
        lastDispatchedH: 800
      )
    )
    XCTAssertTrue(
      BakeRootLayoutLogic.shouldDispatchScrollEvent(
        docOffset: CGPoint(x: 0, y: 120),
        visibleHeight: 800,
        contentHeight: 1600,
        lastDispatchedX: 0,
        lastDispatchedY: 100,
        lastDispatchedH: 800
      )
    )
    XCTAssertTrue(
      BakeRootLayoutLogic.shouldDispatchScrollEvent(
        docOffset: CGPoint(x: 0, y: 0.2),
        visibleHeight: 800,
        contentHeight: 1600,
        lastDispatchedX: 0,
        lastDispatchedY: 0,
        lastDispatchedH: 800
      )
    )
    let scrollPayload = BakeRootLayoutLogic.scrollEventPayload(docOffset: CGPoint(x: 12.345, y: 34.5), visibleHeight: 785)
    XCTAssertEqual(scrollPayload["x"] as? Double, 12.35)
    XCTAssertEqual(scrollPayload["y"] as? Double, 34.5)
    XCTAssertEqual(scrollPayload["height"] as? Double, 785.0)

    XCTAssertFalse(
      BakeRootLayoutLogic.needsFixedScrimHoist(
        rootOrigin: .zero,
        viewportBounds: CGSize(width: 390, height: 844),
        rootBounds: CGSize(width: 390, height: 844),
        hostBounds: CGSize(width: 390, height: 844),
        usesPageScrollView: true,
        pageScrollFrameMatchesRootBounds: true
      )
    )
    XCTAssertTrue(
      BakeRootLayoutLogic.needsFixedScrimHoist(
        rootOrigin: CGPoint(x: 0, y: 59),
        viewportBounds: CGSize(width: 390, height: 785),
        rootBounds: CGSize(width: 390, height: 785),
        hostBounds: CGSize(width: 390, height: 844),
        usesPageScrollView: true,
        pageScrollFrameMatchesRootBounds: true
      )
    )

    XCTAssertTrue(
      BakeRootLayoutLogic.isScreenOf(
        frameInVC: CGRect(x: 0, y: 59, width: 390, height: 785),
        vcBoundsSize: CGSize(width: 390, height: 844),
        vcSafeAreaTop: 59,
        fitsContent: false
      )
    )
    XCTAssertFalse(
      BakeRootLayoutLogic.isScreenOf(
        frameInVC: CGRect(x: 0, y: 59, width: 390, height: 785),
        vcBoundsSize: CGSize(width: 390, height: 844),
        vcSafeAreaTop: 59,
        fitsContent: true
      )
    )
  }

  func testOnlyAWholePageCoversTheFreeArea() {
    func covers(_ root: CGRect, keyboardTop: CGFloat = 810) -> Bool {
      // 390 × 844 with a 59 pt bar above and 34 pt below.
      BakeRootLayoutLogic.coversFreeArea(
        root: root, free: CGRect(x: 0, y: 59, width: 390, height: 751), keyboardTop: keyboardTop
      )
    }
    XCTAssertTrue(covers(CGRect(x: 0, y: 59, width: 390, height: 751)), "between the bars")
    XCTAssertTrue(covers(CGRect(x: 0, y: 59, width: 390, height: 785)), "under the lower one")
    XCTAssertTrue(covers(CGRect(x: 0, y: 0, width: 390, height: 844)), "under both")
    XCTAssertTrue(covers(CGRect(x: 0.4, y: 59.4, width: 389.2, height: 750.2)), "rounding")

    XCTAssertFalse(covers(CGRect(x: 20, y: 160, width: 350, height: 240)), "offset card")
    XCTAssertFalse(covers(CGRect(x: 0, y: 160, width: 390, height: 240)), "full-width card")
    XCTAssertFalse(covers(CGRect(x: 0, y: 59, width: 390, height: 240)), "card from the bar down")
    XCTAssertFalse(covers(CGRect(x: 0, y: 160, width: 390, height: 684)), "card down to the bottom")
    XCTAssertFalse(covers(CGRect(x: 20, y: 0, width: 350, height: 844)), "full-height card")

    XCTAssertTrue(covers(CGRect(x: 0, y: 59, width: 390, height: 441), keyboardTop: 500), "page made shorter")
    XCTAssertFalse(covers(CGRect(x: 0, y: 59, width: 390, height: 600), keyboardTop: 500), "card under the keyboard")
    XCTAssertFalse(BakeRootLayoutLogic.coversFreeArea(root: .zero, free: .zero, keyboardTop: 0))
  }

  // MARK: - Manifest Helpers & Nested Prop Scalar Extraction

  func testReadNestedPropScalarAndEncodeDecodeScreenParams() {
    let root: [String: Any] = [
      "user": [
        "id": NSNumber(value: 42),
        "name": "Ada",
        "active": NSNumber(value: true),
        "ratio": NSNumber(value: 1.5),
        "boundary": NSNumber(value: Double(Int64.max)), // 2^63 must not SIGTRAP
      ],
      "flag": false,
    ]

    XCTAssertEqual(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.id"), "42")
    XCTAssertEqual(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.name"), "Ada")
    XCTAssertEqual(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.active"), "true")
    XCTAssertEqual(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.ratio"), "1.5")
    XCTAssertNotNil(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.boundary"))
    XCTAssertEqual(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "flag"), "false")
    XCTAssertNil(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.missing"))
    XCTAssertNil(BakeManifestLogic.readNestedPropScalar(root, dottedPath: "user.name.deep"))
    XCTAssertNil(BakeManifestLogic.readNestedPropScalar(root, dottedPath: ""))

    XCTAssertNil(BakeManifestLogic.encodeScreenParamsJson(nil))
    XCTAssertNil(BakeManifestLogic.encodeScreenParamsJson(["": "ignored"]))
    let encoded = BakeManifestLogic.encodeScreenParamsJson(["b": "2", "a": "1", "": "skip"])
    XCTAssertEqual(encoded, #"{"a":"1","b":"2"}"#)

    let decoded = BakeManifestLogic.decodeScreenParamsJson(encoded)
    XCTAssertEqual(decoded?["a"] as? String, "1")
    XCTAssertEqual(decoded?["b"] as? String, "2")
    XCTAssertNil(BakeManifestLogic.decodeScreenParamsJson(nil))
    XCTAssertNil(BakeManifestLogic.decodeScreenParamsJson(""))
    XCTAssertNil(BakeManifestLogic.decodeScreenParamsJson("[1,2,3]"))
  }

  func testCollectPrefetchInputsFallbackAndCResultBuilder() {
    let keysJson = #"{"props":["user.id","missing",""],"storage":["token","kv:prefs/theme",""]}"#
    let initialProps: [String: Any] = ["user": ["id": NSNumber(value: 7)]]
    let storage: [String: String] = ["token": "abc", "kv:prefs/theme": "dark"]

    let collected = BakeManifestLogic.collectPrefetchInputs(
      keysJson: keysJson,
      initialProps: initialProps,
      readStorage: { storage[$0] }
    )
    XCTAssertEqual(collected?.propsJson, #"{"user.id":"7"}"#)
    let decodedStorage = BakeManifestLogic.decodeScreenParamsJson(collected?.storageJson)
    XCTAssertEqual(decodedStorage?["token"] as? String, "abc")
    XCTAssertEqual(decodedStorage?["kv:prefs/theme"] as? String, "dark")
    XCTAssertNil(
      BakeManifestLogic.collectPrefetchInputs(keysJson: "not-json", initialProps: initialProps, readStorage: { _ in nil })
    )

    XCTAssertTrue(
      BakeManifestLogic.shouldFallbackToAppBaked(
        bakedDataMissing: true,
        manifestDataMissing: true,
        explicitScreen: nil,
        frameRelPath: "frame.baked"
      )
    )
    XCTAssertFalse(
      BakeManifestLogic.shouldFallbackToAppBaked(
        bakedDataMissing: true,
        manifestDataMissing: false,
        explicitScreen: nil,
        frameRelPath: "frame.baked"
      )
    )
    XCTAssertFalse(
      BakeManifestLogic.shouldFallbackToAppBaked(
        bakedDataMissing: true,
        manifestDataMissing: true,
        explicitScreen: "detail",
        frameRelPath: "frame.baked"
      )
    )

    let okRes = BakeManifestLogic.buildResolvedScreenFromCResult(
      rc: 0,
      screen: "home",
      group: "member",
      frameRelPath: "frames/home.baked",
      paramsJson: #"{"id":"1"}"#
    )
    XCTAssertEqual(
      okRes,
      BakeResolvedManifestScreen(
        ok: true,
        screen: "home",
        group: "member",
        frameRelPath: "frames/home.baked",
        paramsJson: #"{"id":"1"}"#
      )
    )

    let errRes = BakeManifestLogic.buildResolvedScreenFromCResult(
      rc: -1,
      screen: "ignored",
      group: "guest",
      frameRelPath: "ignored.baked",
      paramsJson: #"{"x":"1"}"#
    )
    XCTAssertEqual(
      errRes,
      BakeResolvedManifestScreen(ok: false, screen: nil, group: "guest", frameRelPath: nil, paramsJson: nil)
    )
  }

  func testKeyboardOverlapAndPayload() {
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.computeOverlap(keyboardMinYInView: 508, referenceMaxY: 844), 336)
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.computeOverlap(keyboardMinYInView: 900, referenceMaxY: 844), 0)

    let payload = BakeKeyboardAvoidanceLogic.makeEventPayload(
      state: "willShow",
      height: 0,
      targetHeight: 336,
      bottomInset: 34,
      progress: 0,
      durationMs: 250
    )
    XCTAssertEqual(payload["state"] as? String, "willShow")
    XCTAssertEqual(payload["targetHeight"] as? Double, 336)
    XCTAssertEqual(payload["duration"] as? Double, 250)
  }

  func testKeyboardTransitionSteps() {
    // Duplicate notification at current height is a no-op.
    XCTAssertNil(
      BakeKeyboardAvoidanceLogic.planTransition(
        inFlight: false,
        currentRenderedH: 336,
        animTargetH: 336,
        targetH: 336.2,
        duration: 0.25
      )
    )

    // Reversal mid-flight emits interrupting didShow before willHide.
    let reversal = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: true,
      currentRenderedH: 150,
      animTargetH: 336,
      targetH: 0,
      duration: 0.25
    )
    XCTAssertEqual(reversal?.interruptingEndEvent?.state, "didShow")
    XCTAssertEqual(reversal?.willEvent?.state, "willHide")
    XCTAssertNil(reversal?.immediateDidEvent)

    // Presentation layer at start skips zero-fraction tick; midpoint interpolates cleanly.
    XCTAssertNil(
      BakeKeyboardAvoidanceLogic.computeAnimationStep(
        startH: 0,
        targetH: 300,
        showing: true,
        elapsed: 0.05,
        duration: 0.25,
        presentationY: 0,
        durationMs: 250
      )
    )
    let midStep = BakeKeyboardAvoidanceLogic.computeAnimationStep(
      startH: 0,
      targetH: 300,
      showing: true,
      elapsed: 0.1,
      duration: 0.25,
      presentationY: 180,
      durationMs: 250
    )
    XCTAssertEqual(midStep?.done, false)
    XCTAssertEqual(midStep?.renderedHeight ?? 0, 180, accuracy: 0.01)
    XCTAssertEqual(midStep?.event.state, "move")
    XCTAssertEqual(midStep?.event.progress ?? 0, 0.6, accuracy: 0.001)
  }

  func testKeyboardAboveCardStillPlansShowHideAndResizePairsWithZeroOverlap() {
    let textFrame = CGRect(x: 0, y: 508, width: 390, height: 336)
    let numericFrame = CGRect(x: 0, y: 542, width: 390, height: 302)
    let hiddenFrame = CGRect(x: 0, y: 844, width: 390, height: 336)

    // Showing keyboard while card overlap is 0 still emits willShow + didShow with visible == true.
    let showPlan = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: false,
      currentRenderedH: 0,
      animTargetH: 0,
      targetH: 0,
      duration: 0.25,
      currentVisible: false,
      animTargetVisible: false,
      targetVisible: true,
      currentFrame: CGRect(x: 0, y: 844, width: 390, height: 0),
      animTargetFrame: .zero,
      targetFrame: textFrame
    )
    XCTAssertEqual(showPlan?.showing, true)
    XCTAssertEqual(showPlan?.willEvent?.state, "willShow")
    XCTAssertEqual(showPlan?.willEvent?.visible, true)
    XCTAssertEqual(showPlan?.willEvent?.height, 0)
    XCTAssertEqual(showPlan?.willEvent?.frameInWindow, textFrame)
    XCTAssertEqual(showPlan?.immediateDidEvent?.state, "didShow")
    XCTAssertEqual(showPlan?.immediateDidEvent?.visible, true)
    XCTAssertEqual(showPlan?.immediateDidEvent?.frameInWindow, textFrame)

    // Duplicate notification at identical visible/frame/overlap is a no-op.
    XCTAssertNil(
      BakeKeyboardAvoidanceLogic.planTransition(
        inFlight: false,
        currentRenderedH: 0,
        animTargetH: 0,
        targetH: 0,
        duration: 0.25,
        currentVisible: true,
        animTargetVisible: true,
        targetVisible: true,
        currentFrame: textFrame,
        animTargetFrame: textFrame,
        targetFrame: textFrame
      )
    )

    // Keyboard height change (text -> numeric) while card stays above keyboard updates endCoordinates.
    let resizePlan = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: false,
      currentRenderedH: 0,
      animTargetH: 0,
      targetH: 0,
      duration: 0.25,
      currentVisible: true,
      animTargetVisible: true,
      targetVisible: true,
      currentFrame: textFrame,
      animTargetFrame: textFrame,
      targetFrame: numericFrame
    )
    XCTAssertEqual(resizePlan?.immediateDidEvent?.frameInWindow, numericFrame)
    XCTAssertEqual(resizePlan?.immediateDidEvent?.visible, true)

    // Hiding keyboard while card overlap is 0 still emits willHide + didHide with visible == false.
    let hidePlan = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: false,
      currentRenderedH: 0,
      animTargetH: 0,
      targetH: 0,
      duration: 0.25,
      currentVisible: true,
      animTargetVisible: true,
      targetVisible: false,
      currentFrame: numericFrame,
      animTargetFrame: numericFrame,
      targetFrame: hiddenFrame
    )
    XCTAssertEqual(hidePlan?.showing, false)
    XCTAssertEqual(hidePlan?.willEvent?.state, "willHide")
    XCTAssertEqual(hidePlan?.immediateDidEvent?.state, "didHide")
    XCTAssertEqual(hidePlan?.immediateDidEvent?.visible, false)
    XCTAssertEqual(hidePlan?.immediateDidEvent?.frameInWindow, CGRect(x: 0, y: 844, width: 390, height: 0))
  }

  func testStageManagerScreenToWindowConversionAndSurfaceOverlap() {
    let screenBounds = CGRect(x: 0, y: 0, width: 1366, height: 1024)
    let windowInScreen = CGRect(x: 200, y: 100, width: 600, height: 700)
    let dockedKbScreen = CGRect(x: 0, y: 688, width: 1366, height: 336)

    XCTAssertTrue(
      BakeKeyboardAvoidanceLogic.isKeyboardVisibleOnScreen(
        keyboardScreenRect: dockedKbScreen,
        referenceBounds: screenBounds
      )
    )
    XCTAssertFalse(
      BakeKeyboardAvoidanceLogic.isKeyboardVisibleOnScreen(
        keyboardScreenRect: CGRect(x: 0, y: 1024, width: 1366, height: 336),
        referenceBounds: screenBounds
      )
    )

    let kbInWindow = BakeKeyboardAvoidanceLogic.convertScreenRectToWindow(
      screenRect: dockedKbScreen,
      windowFrameInScreen: windowInScreen
    )
    XCTAssertEqual(kbInWindow, CGRect(x: -200, y: 588, width: 1366, height: 336))
    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.computeSurfaceOverlap(
        surfaceFrameInWindow: CGRect(x: 0, y: 0, width: 600, height: 700),
        keyboardFrameInWindow: kbInWindow
      ),
      112
    )

    // Floating iPad keyboard horizontally offset from an embedded card.
    let floatingKbInWindow = BakeKeyboardAvoidanceLogic.convertScreenRectToWindow(
      screenRect: CGRect(x: 520, y: 480, width: 320, height: 260),
      windowFrameInScreen: windowInScreen
    )
    XCTAssertEqual(floatingKbInWindow, CGRect(x: 320, y: 380, width: 320, height: 260))
    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.computeSurfaceOverlap(
        surfaceFrameInWindow: CGRect(x: 16, y: 80, width: 280, height: 500),
        keyboardFrameInWindow: floatingKbInWindow
      ),
      0
    )
  }

  // MARK: - Layout Dump Enrichment

  func testLayoutDumpEnrichmentKeepsTheLineCountOfTheCore() {
    let rawJson = """
      {
        "nodes": [
          {
            "role": "text",
            "text": "Multi line",
            "fontSize": 16,
            "lineHeight": "20px",
            "rect": [0, 0, 200, 60],
            "lines": 2,
            "text_node_ptr": 1234
          },
          {
            "role": "text",
            "text": "Save",
            "linesError": "no line height",
            "fontSize": 16,
            "rect": [162.609375, 61, 64.796875, 34],
            "node_ptr": 5678
          },
          { "role": "box", "text": "", "lines": null }
        ]
      }
      """
    let enriched = BakeLayoutDumpLogic.enrichLayoutDump(
      jsonString: rawJson,
      defaultFontFamily: ".SFUI",
      displayScale: 3.0,
      fontScale: 1.713,
      contentSizeCategory: "UICTContentSizeCategoryL",
      resolveNodeFontFamily: { ptr in ptr == 1234 ? "JetBrainsMono" : nil }
    )
    XCTAssertEqual(enriched?["source"] as? String, "ios")
    XCTAssertEqual(enriched?["scale"] as? CGFloat, 3.0)
    XCTAssertEqual(enriched?["fontScale"] as? Double, Double(Float(1.713)))
    XCTAssertEqual(enriched?["contentSize"] as? String, "UICTContentSizeCategoryL")

    let nodes = enriched?["nodes"] as? [[String: Any]]
    XCTAssertEqual(nodes?.count, 3)
    XCTAssertEqual(nodes?[0]["font"] as? String, "JetBrainsMono")
    // The box is three lines tall. The core counted two.
    XCTAssertEqual(nodes?[0]["lines"] as? Int, 2)
    XCTAssertNil(nodes?[0]["text_node_ptr"])
    let rect = (nodes?[1]["rect"] as? [NSNumber])?.map(\.floatValue)
    XCTAssertNotEqual(rect, [163, 61, 64, 34])
    XCTAssertEqual(rect?.map(\.bitPattern), [Float(162.609375), 61, 64.796875, 34].map(\.bitPattern))
    XCTAssertEqual(nodes?[1]["font"] as? String, ".SFUI")
    XCTAssertNil(nodes?[1]["lines"])
    XCTAssertEqual(nodes?[1]["linesError"] as? String, "no line height")
    XCTAssertTrue(nodes?[2]["lines"] is NSNull)
    XCTAssertNil(nodes?[1]["node_ptr"])

    XCTAssertNil(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: "not-json",
        defaultFontFamily: ".SFUI",
        displayScale: 2.0,
        fontScale: 1,
        contentSizeCategory: "M",
        resolveNodeFontFamily: { _ in nil }
      )
    )
  }

  func testPostCommitActionsUpdatesMotionLinkWhenHostCallsAndLayoutAreZeroAndMotionIsActive() {
    let inlineMotionStart = BakeRootLayoutLogic.postCommitActions(
      hostCalls: 0,
      layoutMs: 0,
      hasActiveMotion: true,
      hasMotionLink: false
    )
    XCTAssertFalse(inlineMotionStart.syncChrome)
    XCTAssertTrue(inlineMotionStart.updateMotionLink)

    let motionCancelled = BakeRootLayoutLogic.postCommitActions(
      hostCalls: 0,
      layoutMs: 0,
      hasActiveMotion: false,
      hasMotionLink: true
    )
    XCTAssertFalse(motionCancelled.syncChrome)
    XCTAssertTrue(motionCancelled.updateMotionLink)

    let idle = BakeRootLayoutLogic.postCommitActions(
      hostCalls: 0,
      layoutMs: 0,
      hasActiveMotion: false,
      hasMotionLink: false
    )
    XCTAssertFalse(idle.syncChrome)
    XCTAssertFalse(idle.updateMotionLink)

    let hostMutated = BakeRootLayoutLogic.postCommitActions(
      hostCalls: 1,
      layoutMs: 0,
      hasActiveMotion: false,
      hasMotionLink: false
    )
    XCTAssertTrue(hostMutated.syncChrome)
    XCTAssertTrue(hostMutated.updateMotionLink)
  }

  func testLayoutDumpViewVisibilityHandlesClippingHiddenAlphaOffWindowAndPresentedWindows() throws {
    // 1. Anchored overlay menu clipped to 2pt by a clipsToBounds ancestor (#392 regression).
    let clippedSnap = BakeLayoutDumpLogic.computeViewVisibility(
      inWindow: true,
      viewFrameInWindow: CGRect(x: 40, y: 241, width: 200, height: 66),
      viewIsHidden: false,
      viewAlpha: 1.0,
      windowBounds: CGRect(x: 0, y: 0, width: 390, height: 844),
      ancestors: [
        BakeLayoutDumpAncestorClip(
          frameInWindow: CGRect(x: 40, y: 239, width: 200, height: 4),
          clipsToBounds: true,
          isHidden: false,
          alpha: 1.0,
          isPageScrollContainer: false
        ),
      ],
      documentOriginInWindow: .zero,
      inPresentedWindow: false
    )
    XCTAssertTrue(clippedSnap.inWindow)
    XCTAssertFalse(clippedSnap.isHidden)
    XCTAssertTrue(clippedSnap.isVisibleOnScreen)
    XCTAssertEqual(clippedSnap.windowFrame, CGRect(x: 40, y: 241, width: 200, height: 66))
    XCTAssertEqual(clippedSnap.clippedWindowFrame, CGRect(x: 40, y: 241, width: 200, height: 2))
    XCTAssertEqual(clippedSnap.innerClippedDocumentFrame, CGRect(x: 40, y: 241, width: 200, height: 2))

    // 2. Hidden view or alpha == 0 reports not on screen and zeroes visible bounds.
    let hiddenSnap = BakeLayoutDumpLogic.computeViewVisibility(
      inWindow: true,
      viewFrameInWindow: CGRect(x: 10, y: 20, width: 100, height: 40),
      viewIsHidden: true,
      viewAlpha: 1.0,
      windowBounds: CGRect(x: 0, y: 0, width: 390, height: 844),
      ancestors: [],
      documentOriginInWindow: .zero,
      inPresentedWindow: false
    )
    XCTAssertTrue(hiddenSnap.inWindow)
    XCTAssertTrue(hiddenSnap.isHidden)
    XCTAssertFalse(hiddenSnap.isVisibleOnScreen)
    XCTAssertEqual(hiddenSnap.clippedWindowFrame, .zero)

    let zeroAlphaSnap = BakeLayoutDumpLogic.computeViewVisibility(
      inWindow: true,
      viewFrameInWindow: CGRect(x: 10, y: 20, width: 100, height: 40),
      viewIsHidden: false,
      viewAlpha: 0.0,
      windowBounds: CGRect(x: 0, y: 0, width: 390, height: 844),
      ancestors: [],
      documentOriginInWindow: .zero,
      inPresentedWindow: false
    )
    XCTAssertFalse(zeroAlphaSnap.isVisibleOnScreen)
    XCTAssertEqual(zeroAlphaSnap.effectiveAlpha, 0.0)
    XCTAssertEqual(zeroAlphaSnap.clippedWindowFrame, .zero)

    // 3. Unattached view (window == nil) reports inWindow == false, onScreen == false.
    let detachedSnap = BakeLayoutDumpLogic.computeViewVisibility(
      inWindow: false,
      viewFrameInWindow: CGRect(x: 10, y: 20, width: 100, height: 40),
      viewIsHidden: false,
      viewAlpha: 1.0,
      windowBounds: nil,
      ancestors: [],
      documentOriginInWindow: .zero,
      inPresentedWindow: false
    )
    XCTAssertFalse(detachedSnap.inWindow)
    XCTAssertFalse(detachedSnap.isVisibleOnScreen)
    XCTAssertEqual(detachedSnap.windowFrame, .zero)
    XCTAssertEqual(detachedSnap.clippedWindowFrame, .zero)

    // 4. Enriching JSON replaces core lies for hidden/detached nodes and records clipped visibleRect.
    let rawJson = """
      {
        "nodes": [
          { "path": "0", "role": "box", "rect": [40, 241, 200, 66], "node_ptr": 101 },
          { "path": "1", "role": "box", "rect": [10, 20, 100, 40], "node_ptr": 102 },
          { "path": "2", "role": "box", "rect": [10, 80, 100, 40], "node_ptr": 103 }
        ]
      }
      """
    let enriched = try XCTUnwrap(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: rawJson,
        defaultFontFamily: ".SFUI",
        displayScale: 3.0,
        fontScale: 1.0,
        contentSizeCategory: "UICTContentSizeCategoryL",
        resolveNodeFontFamily: { _ in nil },
        resolveNodeViewSnapshot: { ptr in
          switch ptr {
          case 101: return clippedSnap
          case 102: return hiddenSnap
          case 103: return detachedSnap
          default: return nil
          }
        }
      )
    )
    let nodes = try XCTUnwrap(enriched["nodes"] as? [[String: Any]])
    XCTAssertEqual(nodes[0]["clipped"] as? Bool, true)
    XCTAssertEqual((nodes[0]["visibleFrame"] as? [Double]), [40, 241, 200, 2])
    XCTAssertEqual((nodes[0]["visibleRect"] as? [Double]), [40, 241, 200, 2])

    XCTAssertEqual(nodes[1]["onScreen"] as? Bool, false)
    XCTAssertEqual(nodes[1]["isHidden"] as? Bool, true)
    XCTAssertEqual((nodes[1]["rect"] as? [Double]), [0, 0, 0, 0])

    XCTAssertEqual(nodes[2]["inWindow"] as? Bool, false)
    XCTAssertEqual(nodes[2]["onScreen"] as? Bool, false)
    XCTAssertEqual((nodes[2]["rect"] as? [Double]), [0, 0, 0, 0])
  }

  func testBrownfieldOffsetSmallerRootViewportWithAndWithoutHostNavBarOverlap() {
    // Embedded 358x300 card positioned at y = 120 below a 91pt host UINavigationBar:
    // no safe-area overlap -> full 300pt page viewport (never uses 844pt screen height).
    let noOverlapInsets = BakeRootLayoutLogic.effectiveLayoutSafeInsets(
      fitsContent: false,
      ignoresSafeArea: false,
      isHostingExternalHeader: false,
      safeAreaInsets: .zero
    )
    let noOverlapFrame = BakeRootLayoutLogic.effectiveSafeFrame(
      boundsSize: CGSize(width: 358, height: 300),
      insets: noOverlapInsets
    )
    XCTAssertEqual(noOverlapFrame, CGRect(x: 0, y: 0, width: 358, height: 300))
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: noOverlapFrame.height,
        fitsContent: false,
        screenHeight: 844,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 0
      ),
      300
    )

    // Embedded 358x300 card positioned at y = 60 (partially overlapping 91pt host UINavigationBar
    // by 31pt): subtracts only the 31pt overlapping portion inside the root -> 269pt.
    let partialOverlapInsets = BakeRootLayoutLogic.effectiveLayoutSafeInsets(
      fitsContent: false,
      ignoresSafeArea: false,
      isHostingExternalHeader: false,
      safeAreaInsets: BakeRootInsets(top: 31, left: 0, bottom: 0, right: 0)
    )
    let partialOverlapFrame = BakeRootLayoutLogic.effectiveSafeFrame(
      boundsSize: CGSize(width: 358, height: 300),
      insets: partialOverlapInsets
    )
    XCTAssertEqual(partialOverlapFrame, CGRect(x: 0, y: 31, width: 358, height: 269))
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: partialOverlapFrame.height,
        fitsContent: false,
        screenHeight: 844,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 0
      ),
      269
    )

    // Offset root hosting an external header inside a host UINavigationBar:
    // effectiveLayoutSafeInsets.top is 0 so adjustedTopInset (44pt) is subtracted exactly once.
    let externalInsets = BakeRootLayoutLogic.effectiveLayoutSafeInsets(
      fitsContent: false,
      ignoresSafeArea: false,
      isHostingExternalHeader: true,
      safeAreaInsets: BakeRootInsets(top: 44, left: 0, bottom: 0, right: 0)
    )
    XCTAssertEqual(externalInsets.top, 0)
    let externalFrame = BakeRootLayoutLogic.effectiveSafeFrame(
      boundsSize: CGSize(width: 358, height: 300),
      insets: externalInsets
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: externalFrame.height,
        fitsContent: false,
        screenHeight: 844,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 44
      ),
      256
    )
    // Transparent header in the same offset root subtracts 0 -> full 300pt.
    XCTAssertEqual(
      BakeRootLayoutLogic.effectiveViewportHeight(
        safeFrameHeight: externalFrame.height,
        fitsContent: false,
        screenHeight: 844,
        hasPinnedTabBarInRoot: false,
        tabBarBottomInset: 0,
        usesPageScrollView: true,
        adjustedTopInset: 0
      ),
      300
    )
  }

  func testWindowCoordinateAlignmentOnOffsetRootWithOpaqueHeaderAndModal() {
    // Embedded Brownfield card (320x260) at window (24, 130) below an opaque 56pt header
    // -> page viewport origin in UIWindow = (24, 186). Target at (16, 20) inside page -> window (40, 206).
    let targetWindowOrigin = CGPoint(x: 40, y: 206)
    let touchInWindow = CGPoint(x: targetWindowOrigin.x + 15, y: targetWindowOrigin.y + 18)
    let scroll = CGPoint(x: 4, y: 12)

    // 1. Page & fixed touch/hover attached to UIWindow: clientX/Y == UIWindow coords; pageX/Y adds scroll.
    let pageCoords = BakeRootLayoutLogic.resolvePointerCoords(
      pointInCoordView: touchInWindow,
      hasWindow: true,
      pageViewportOrigin: CGPoint(x: 0, y: 56),
      scrollOffset: scroll
    )
    XCTAssertEqual(pageCoords.client.x, 55, accuracy: 0.001)
    XCTAssertEqual(pageCoords.client.y, 224, accuracy: 0.001)
    XCTAssertEqual(pageCoords.page.x, 59, accuracy: 0.001)
    XCTAssertEqual(pageCoords.page.y, 236, accuracy: 0.001)

    // 2. Hoisted <Modal> touch at the same window point: identical clientX/Y AND per CSSOM View
    //    pageX/Y also adds viewport scroll offset for fixed views and dialogs/modals.
    let modalCoords = BakeRootLayoutLogic.resolvePointerCoords(
      pointInCoordView: touchInWindow,
      hasWindow: true,
      pageViewportOrigin: .zero,
      scrollOffset: scroll
    )
    XCTAssertEqual(modalCoords.client.x, pageCoords.client.x, accuracy: 0.001)
    XCTAssertEqual(modalCoords.client.y, pageCoords.client.y, accuracy: 0.001)
    XCTAssertEqual(modalCoords.page.x, 59, accuracy: 0.001)
    XCTAssertEqual(modalCoords.page.y, 236, accuracy: 0.001)

    // 3. Drag subtraction (clientX - rect.x, clientY - rect.y) yields exact local offset (15, 18).
    XCTAssertEqual(pageCoords.client.x - targetWindowOrigin.x, 15, accuracy: 0.001)
    XCTAssertEqual(pageCoords.client.y - targetWindowOrigin.y, 18, accuracy: 0.001)
    XCTAssertEqual(modalCoords.client.x - targetWindowOrigin.x, 15, accuracy: 0.001)
    XCTAssertEqual(modalCoords.client.y - targetWindowOrigin.y, 18, accuracy: 0.001)

    // 4. Top-band scrim tap emits OS window coordinates (live gesture location or rootWindowOrigin fallback).
    let liveTap = BakeRootLayoutLogic.resolveTopBandScrimTapCoords(
      gestureLocationInWindow: CGPoint(x: 120, y: 40),
      rootWindowOrigin: CGPoint(x: 24, y: 186),
      scrollOffset: scroll
    )
    XCTAssertEqual(liveTap.client.x, 120, accuracy: 0.001)
    XCTAssertEqual(liveTap.client.y, 40, accuracy: 0.001)
    XCTAssertEqual(liveTap.page.x, 124, accuracy: 0.001)
    XCTAssertEqual(liveTap.page.y, 52, accuracy: 0.001)

    let fallbackTap = BakeRootLayoutLogic.resolveTopBandScrimTapCoords(
      gestureLocationInWindow: nil,
      rootWindowOrigin: CGPoint(x: 24, y: 186),
      scrollOffset: scroll
    )
    XCTAssertEqual(fallbackTap.client.x, 24, accuracy: 0.001)
    XCTAssertEqual(fallbackTap.client.y, 186, accuracy: 0.001)
  }
}
