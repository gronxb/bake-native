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

  func testJsViewportHeightAndScrollBottomInset() {
    // Non-scroll page returns rawHeight unchanged.
    XCTAssertEqual(
      BakeRootLayoutLogic.jsViewportHeight(
        rawHeight: 785,
        usesPageScrollView: false,
        adjustedTopInset: 96,
        adjustedBottomInset: 336,
        keyboardBottomInset: 336
      ),
      785
    )

    // Keyboard bottom inset is excluded from baseBottom; nav-bar top + tabBar bottom remain subtracted.
    XCTAssertEqual(
      BakeRootLayoutLogic.jsViewportHeight(
        rawHeight: 844,
        usesPageScrollView: true,
        adjustedTopInset: 98,
        adjustedBottomInset: 336,
        keyboardBottomInset: 336
      ),
      746
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.jsViewportHeight(
        rawHeight: 844,
        usesPageScrollView: true,
        adjustedTopInset: 98,
        adjustedBottomInset: 84,
        keyboardBottomInset: 0
      ),
      662
    )

    // Scroll bottom inset removes system home-indicator inset when adjustment != .never.
    XCTAssertEqual(
      BakeRootLayoutLogic.pageScrollBottomInset(
        contentInsetAdjustmentIsNever: true,
        scrollViewSafeAreaBottom: 34,
        tabBarBottomInset: 84,
        keyboardBottomInset: 0
      ),
      84
    )
    XCTAssertEqual(
      BakeRootLayoutLogic.pageScrollBottomInset(
        contentInsetAdjustmentIsNever: false,
        scrollViewSafeAreaBottom: 34,
        tabBarBottomInset: 84,
        keyboardBottomInset: 300
      ),
      266
    )
  }

  // MARK: - Visual Viewport Snapshot Diffing

  func testVisualViewportSnapshotCreationDiffingAndPayload() {
    XCTAssertNil(
      BakeVisualViewportSnapshot.make(
        rawWidth: 0,
        rawHeight: 844,
        keyboardOverlap: 0,
        scrollOffset: .zero,
        totalPan: 0
      )
    )

    let s1 = BakeVisualViewportSnapshot.make(
      rawWidth: 390,
      rawHeight: 785,
      keyboardOverlap: 300,
      scrollOffset: CGPoint(x: -10, y: 120.456),
      totalPan: 40.124
    )
    let s2 = BakeVisualViewportSnapshot.make(
      rawWidth: 390,
      rawHeight: 785,
      keyboardOverlap: 300,
      scrollOffset: CGPoint(x: 0, y: 120.459),
      totalPan: 40.121
    )
    let s3 = BakeVisualViewportSnapshot.make(
      rawWidth: 390,
      rawHeight: 785,
      keyboardOverlap: 336,
      scrollOffset: CGPoint(x: 0, y: 120.456),
      totalPan: 40.124
    )

    XCTAssertNotNil(s1)
    XCTAssertEqual(s1, s2, "sub-hundredth pan/scroll noise rounds to equal snapshots")
    XCTAssertNotEqual(s1, s3, "keyboard height change produces a distinct snapshot")

    let payload = s1!.payloadDictionary()
    XCTAssertEqual(payload["width"] as? Double, 390)
    XCTAssertEqual(payload["height"] as? Double, 485)
    XCTAssertEqual(payload["offsetTop"] as? Double, 40.12)
    XCTAssertEqual(payload["pageLeft"] as? Double, 0)
    XCTAssertEqual(payload["pageTop"] as? Double, 160.58)
    XCTAssertEqual(payload["scale"] as? Double, 1.0)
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

  // MARK: - Keyboard Avoidance Logic

  func testKeyboardOverlapModeGatingAndExclusions() {
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.normalizeModuleMode(nil), "auto")
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.normalizeModuleMode("AUTO"), "auto")
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.normalizeModuleMode("Manual"), "manual")
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.normalizeModuleMode("other"), "auto")

    XCTAssertEqual(BakeKeyboardAvoidanceLogic.computeOverlap(keyboardMinYInView: 508, referenceMaxY: 844), 336)
    XCTAssertEqual(BakeKeyboardAvoidanceLogic.computeOverlap(keyboardMinYInView: 900, referenceMaxY: 844), 0)

    XCTAssertTrue(
      BakeKeyboardAvoidanceLogic.shouldAvoid(
        mode: "auto",
        hasKeyboardRect: true,
        keyboardOverlap: 336,
        fitsContent: false,
        hasWindow: true,
        hasActiveOverlayOrModal: false,
        isInsideModal: false
      )
    )

    XCTAssertFalse(
      BakeKeyboardAvoidanceLogic.shouldAvoid(
        mode: "manual",
        hasKeyboardRect: true,
        keyboardOverlap: 336,
        fitsContent: false,
        hasWindow: true,
        hasActiveOverlayOrModal: false,
        isInsideModal: false
      )
    )

    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.clampScrollOffsetY(
        savedOffsetY: 999,
        contentHeight: 1200,
        adjustedTopInset: 20,
        adjustedBottomInset: 300,
        scrollBoundsHeight: 800
      ),
      700
    )
    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.clampScrollOffsetY(
        savedOffsetY: -200,
        contentHeight: 1200,
        adjustedTopInset: 20,
        adjustedBottomInset: 300,
        scrollBoundsHeight: 800
      ),
      -20
    )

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

    // Modal / overlay / zero-overlap exclusions.
    XCTAssertFalse(
      BakeKeyboardAvoidanceLogic.shouldAvoid(
        mode: "auto",
        hasKeyboardRect: true,
        keyboardOverlap: 0,
        fitsContent: false,
        hasWindow: true,
        hasActiveOverlayOrModal: false,
        isInsideModal: false
      )
    )
    XCTAssertFalse(
      BakeKeyboardAvoidanceLogic.shouldAvoid(
        mode: "auto",
        hasKeyboardRect: true,
        keyboardOverlap: 336,
        fitsContent: false,
        hasWindow: true,
        hasActiveOverlayOrModal: true,
        isInsideModal: false
      )
    )
    XCTAssertFalse(
      BakeKeyboardAvoidanceLogic.shouldAvoid(
        mode: "auto",
        hasKeyboardRect: true,
        keyboardOverlap: 336,
        fitsContent: false,
        hasWindow: true,
        hasActiveOverlayOrModal: false,
        isInsideModal: true
      )
    )
  }

  func testKeyboardFixedBoxPanFlowScrollAndTransitionSteps() {
    // Fixed bottom composer (y=754..844, field at y=766) with keyboard top at 508 -> pan = 336.
    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.computeFixedBoxPan(
        keyboardTopUnpanned: 508,
        boxMaxYUnpanned: 844,
        fieldMinYUnpanned: 766
      ),
      336
    )
    // Never pans the field past the top edge (clamped by fieldMinYUnpanned).
    XCTAssertEqual(
      BakeKeyboardAvoidanceLogic.computeFixedBoxPan(
        keyboardTopUnpanned: 200,
        boxMaxYUnpanned: 844,
        fieldMinYUnpanned: 100
      ),
      100
    )

    // In-flow field covered by keyboard scrolls up; already visible field returns nil.
    let targetY = BakeKeyboardAvoidanceLogic.computeFlowScrollTargetY(
      keyboardMinYInView: 508,
      fieldFrameInView: CGRect(x: 16, y: 600, width: 358, height: 40),
      currentOffsetY: 0,
      contentHeight: 1400,
      adjustedTopInset: 0,
      adjustedBottomInset: 336,
      scrollBoundsHeight: 844
    )
    XCTAssertEqual(targetY ?? -1, 212, accuracy: 0.5)

    XCTAssertNil(
      BakeKeyboardAvoidanceLogic.computeFlowScrollTargetY(
        keyboardMinYInView: 508,
        fieldFrameInView: CGRect(x: 16, y: 120, width: 358, height: 40),
        currentOffsetY: 0,
        contentHeight: 1400,
        adjustedTopInset: 0,
        adjustedBottomInset: 336,
        scrollBoundsHeight: 844
      )
    )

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

  // MARK: - Layout Dump Enrichment

  func testLayoutDumpEnrichmentAndLineCountEstimation() {
    XCTAssertEqual(
      BakeLayoutDumpLogic.estimateLineCount(role: "text", fontSize: 16, lineHeightSpec: "20px", boxHeight: 60, existingLines: nil),
      3
    )
    XCTAssertEqual(
      BakeLayoutDumpLogic.estimateLineCount(role: "button", fontSize: 16, lineHeightSpec: "20px", boxHeight: 60, existingLines: nil),
      1
    )
    XCTAssertEqual(
      BakeLayoutDumpLogic.estimateLineCount(role: "text", fontSize: 16, lineHeightSpec: "normal", boxHeight: 40, existingLines: 5),
      5
    )

    let rawJson = """
      {
        "nodes": [
          {
            "role": "text",
            "text": "Multi line",
            "fontSize": 16,
            "lineHeight": "20px",
            "rect": [0, 0, 200, 60],
            "text_node_ptr": 1234
          },
          {
            "role": "button",
            "text": "Save",
            "fontSize": 16,
            "rect": [0, 70, 100, 44],
            "node_ptr": 5678
          }
        ]
      }
      """
    let enriched = BakeLayoutDumpLogic.enrichLayoutDump(
      jsonString: rawJson,
      defaultFontFamily: ".SFUI",
      displayScale: 3.0,
      contentSizeCategory: "UICTContentSizeCategoryL",
      resolveNodeFontFamily: { ptr in ptr == 1234 ? "JetBrainsMono" : nil }
    )
    XCTAssertEqual(enriched?["source"] as? String, "ios")
    XCTAssertEqual(enriched?["scale"] as? CGFloat, 3.0)
    XCTAssertEqual(enriched?["contentSize"] as? String, "UICTContentSizeCategoryL")

    let nodes = enriched?["nodes"] as? [[String: Any]]
    XCTAssertEqual(nodes?.count, 2)
    XCTAssertEqual(nodes?[0]["font"] as? String, "JetBrainsMono")
    XCTAssertEqual(nodes?[0]["lines"] as? Int, 3)
    XCTAssertNil(nodes?[0]["text_node_ptr"])
    XCTAssertEqual(nodes?[1]["font"] as? String, ".SFUI")
    XCTAssertEqual(nodes?[1]["lines"] as? Int, 1)
    XCTAssertNil(nodes?[1]["node_ptr"])

    XCTAssertNil(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: "not-json",
        defaultFontFamily: ".SFUI",
        displayScale: 2.0,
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
}
