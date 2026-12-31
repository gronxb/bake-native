import XCTest
@testable import BakeNativeKit

final class BakeScreenAnimationTests: XCTestCase {
  func testAllRnsV5PresetsExistAndResolve() {
    let expected: Set<String> = [
      "default",
      "none",
      "fade",
      "fadeFromBottom",
      "fadeFromTop",
      "slideFromRight",
      "slideFromLeft",
      "slideFromBottom",
      "slideFromTop",
      "iosFromRight",
      "iosFromLeft",
    ]
    XCTAssertEqual(Set(BakeScreenPresetName.allCases.map(\.rawValue)), expected)

    // Untimed presets return nil from resolveAnimated (default uses UIKit native, none suppresses animation).
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .default, context: [:]))
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .none, context: [:]))

    // All 9 animated presets resolve to positive push/pop timelines with proper Z-order.
    for preset in BakeScreenPresetName.allCases where preset != .default && preset != .none {
      let def = BakeScreenAnimationPresets.resolveAnimated(name: preset, context: [:])
      XCTAssertNotNil(def, "Expected timeline for \(preset.rawValue)")
      XCTAssertEqual(def?.push.exitZOrder, .under)
      XCTAssertEqual(def?.pop.exitZOrder, .over)
      XCTAssertGreaterThan(def?.push.durationMs ?? 0, 0)
      XCTAssertGreaterThan(def?.pop.durationMs ?? 0, 0)
    }
  }

  func testOptionValidationAndFallbackMatchRnsV5() {
    // Untimed presets reject options.
    XCTAssertNil(parseBakeScreenPresetOptions(preset: .default, context: ["duration": 200]))
    XCTAssertNil(parseBakeScreenPresetOptions(preset: .none, context: ["easing": "linear"]))

    // Timed presets accept duration + easing, ignore non-animation context keys, reject distance.
    let slideOpts = parseBakeScreenPresetOptions(
      preset: .slideFromRight,
      context: ["duration": 500, "easing": "emphasizedDecelerate", "hideTabBar": true]
    )
    XCTAssertEqual(slideOpts?.durationMs, 500)
    XCTAssertEqual(slideOpts?.easing, .named(.emphasizedDecelerate))
    XCTAssertNil(parseBakeScreenPresetOptions(preset: .slideFromRight, context: ["distance": "12%"]))

    // Fade-from-edge accepts distance in % or dp + cubic bezier easing.
    let fadeEdge = parseBakeScreenPresetOptions(
      preset: .fadeFromBottom,
      context: ["duration": 700, "easing": [0.2, 0.0, 0.0, 1.0], "distance": "16%"]
    )
    XCTAssertEqual(fadeEdge?.durationMs, 700)
    XCTAssertEqual(fadeEdge?.easing, .bezier(x1: 0.2, y1: 0.0, x2: 0.0, y2: 1.0))
    XCTAssertEqual(fadeEdge?.distance, .percent(0.16))

    let dpOpts = parseBakeScreenPresetOptions(preset: .fadeFromTop, context: ["distance": 48])
    XCTAssertEqual(dpOpts?.distance, .dp(48))

    // Malformed values reject and cause resolveAnimated to return nil (fallback to default).
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .fade, context: ["duration": 0]))
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .fade, context: ["duration": -50]))
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .fade, context: ["easing": "unknown"]))
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .fade, context: ["easing": [1.5, 0, 0, 1]]))
    XCTAssertNil(BakeScreenAnimationPresets.resolveAnimated(name: .fadeFromBottom, context: ["distance": "-5%"]))
  }

  /// Runs in Release too: an optimized build can lose the fields of an optional struct (#1093).
  func testAnAppsOwnOptionsReachTheTransition() {
    let def = BakeScreenAnimationPresets.resolveAnimated(
      name: .fadeFromBottom,
      context: ["duration": 700, "easing": "linear", "distance": 48]
    )
    let timing = BakeScreenTiming(startMs: 0, durationMs: 700, easing: .named(.linear))
    XCTAssertEqual(def?.push.enter.tracks.last, .translate(axis: .y, from: .dp(48), to: .zero, timing: timing))
  }

  func testAsymmetricRetimingAndEasingCurves() {
    // fadeFromBottom is 350ms push / 250ms pop. Retiming to 700ms doubles both.
    let def = BakeScreenAnimationPresets.resolveAnimated(name: .fadeFromBottom, context: ["duration": 700])
    XCTAssertEqual(def?.push.durationMs, 700)
    XCTAssertEqual(def?.pop.durationMs, 500)

    // Every easing curve maps 0 -> 0, 1 -> 1, and stays finite in (0, 1).
    for name in BakeScreenEasingName.allCases {
      let curve = BakeScreenEasing.named(name)
      XCTAssertEqual(curve.evaluate(0), 0, accuracy: 1e-6)
      XCTAssertEqual(curve.evaluate(1), 1, accuracy: 1e-6)
      let mid = curve.evaluate(0.5)
      XCTAssertTrue(mid.isFinite && mid > 0 && mid < 1, "Unexpected midpoint \(mid) for \(name)")
    }

    // Material 3 emphasized spline passes through the exact split point (0.166666, 0.4).
    XCTAssertEqual(BakeScreenEasing.named(.emphasized).evaluate(0.166666), 0.4, accuracy: 0.01)

    // Custom cubic bezier works accurately.
    let bezier = BakeScreenEasing.bezier(x1: 0.42, y1: 0, x2: 0.58, y2: 1)
    XCTAssertEqual(bezier.evaluate(0.5), 0.5, accuracy: 1e-3)
  }

  func testIosParallaxAndDimTracksMatchRnsV5() {
    let def = BakeScreenAnimationPresets.resolveAnimated(name: .iosFromRight, context: [:])
    XCTAssertEqual(def?.push.durationMs, 200)
    XCTAssertEqual(def?.pop.durationMs, 200)
    // Exiting screen on push has 30% parallax translation + 0 -> 0.1 black dim scrim.
    let hasDim = def?.push.exit.tracks.contains(where: {
      if case .dim(let from, let to, _) = $0 { return from == 0 && to == 0.1 }
      return false
    }) ?? false
    XCTAssertTrue(hasDim)
  }

  #if canImport(UIKit)
  @MainActor
  func testAllTwelveBuiltInTemplatesRegisteredInUIKit() {
    let expected: Set<String> = [
      "default",
      "none",
      "fade",
      "fadeFromBottom",
      "fadeFromTop",
      "slideFromRight",
      "slideFromLeft",
      "slideFromBottom",
      "slideFromTop",
      "iosFromRight",
      "iosFromLeft",
      "zoom",
    ]
    XCTAssertEqual(Set(BakeScreenTemplate.builtIns.keys), expected)

    let dummyFrom = UIViewController()
    let dummyTo = UIViewController()
    for name in expected where name != "default" && name != "none" && name != "zoom" {
      guard case .animator(let make) = BakeScreenTemplate.builtIns[name] else {
        XCTFail("Expected .animator template for \(name)")
        continue
      }
      let pushAnim = make(.push, dummyFrom, dummyTo, [:])
      let popAnim = make(.pop, dummyFrom, dummyTo, [:])
      XCTAssertTrue(pushAnim is BakeScreenTimelineAnimator, "\(name) push should use BakeScreenTimelineAnimator")
      XCTAssertTrue(popAnim is BakeScreenTimelineAnimator, "\(name) pop should use BakeScreenTimelineAnimator")
      // Invalid option falls back to nil (UIKit default transition).
      XCTAssertNil(make(.push, dummyFrom, dummyTo, ["duration": -10]))
    }

    // `none` marks destination.suppressesAnimation = true when valid, and falls back to default when given disallowed options.
    let page = BakePageController()
    let invalidPage = BakePageController()
    if case .configure(let cfg) = BakeScreenTemplate.builtIns["none"] {
      cfg(BakeNativeRootView(frame: .zero), dummyFrom, page, [:])
      cfg(BakeNativeRootView(frame: .zero), dummyFrom, invalidPage, ["duration": 200])
    } else {
      XCTFail("Expected .configure template for none")
    }
    XCTAssertTrue(page.suppressesAnimation)
    XCTAssertFalse(invalidPage.suppressesAnimation)

    // Default iOS pop timeline for replaceAnimation="pop" over a default screen has ZOrder.over and positive duration.
    let defaultPop = BakeScreenAnimationPresets.defaultIosPopTimeline()
    XCTAssertEqual(defaultPop.exitZOrder, .over)
    XCTAssertEqual(defaultPop.durationMs, 350)
  }

  @MainActor
  func testPageControllerHidesAccessibilityWhileDisappearingAndRestoresOnAppear() {
    let page = BakePageController()
    _ = page.view
    XCTAssertFalse(page.view.accessibilityElementsHidden)
    page.beginAppearanceTransition(false, animated: true)
    page.endAppearanceTransition()
    XCTAssertTrue(page.view.accessibilityElementsHidden)
    page.beginAppearanceTransition(true, animated: true)
    page.endAppearanceTransition()
    XCTAssertFalse(page.view.accessibilityElementsHidden)
  }
  #endif
}
