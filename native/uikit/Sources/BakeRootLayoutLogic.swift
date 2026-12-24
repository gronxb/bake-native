import CoreGraphics
import Foundation

/// Pure value representation of safe-area or content edge insets, usable without UIKit.
struct BakeRootInsets: Equatable, Sendable {
  var top: CGFloat
  var left: CGFloat
  var bottom: CGFloat
  var right: CGFloat

  static let zero = BakeRootInsets(top: 0, left: 0, bottom: 0, right: 0)

  static func insetsEqual(
    _ a: BakeRootInsets,
    _ b: BakeRootInsets,
    tolerance: CGFloat = 0.5
  ) -> Bool {
    abs(a.top - b.top) <= tolerance
      && abs(a.left - b.left) <= tolerance
      && abs(a.bottom - b.bottom) <= tolerance
      && abs(a.right - b.right) <= tolerance
  }
}

/// Pure layout, safe-area, viewport, scrim, and luminance calculations for `BakeNativeRootView`.
enum BakeRootLayoutLogic {
  /// The insets the page box keeps clear. The bottom is never one of them: the page runs to
  /// the bottom edge, under the home indicator, as a page does in mobile Safari, and
  /// `env(safe-area-inset-bottom)` (`cssSafeInsets`) tells it how much to clear.
  static func effectiveLayoutSafeInsets(
    fitsContent: Bool,
    ignoresSafeArea: Bool,
    isHostingExternalHeader: Bool,
    safeAreaInsets: BakeRootInsets
  ) -> BakeRootInsets {
    if fitsContent || ignoresSafeArea {
      return .zero
    }
    return BakeRootInsets(
      top: isHostingExternalHeader ? 0 : safeAreaInsets.top,
      left: safeAreaInsets.left,
      bottom: 0,
      right: safeAreaInsets.right
    )
  }

  /// `env(safe-area-inset-*)`: the part of the page box under system chrome. The sides the host
  /// insets (`effectiveLayoutSafeInsets`) are 0; a pinned tab bar covers the bottom itself.
  static func cssSafeInsets(
    ignoresSafeArea: Bool,
    hasVisibleTabBar: Bool,
    safeAreaInsets: BakeRootInsets
  ) -> BakeRootInsets {
    if ignoresSafeArea {
      return safeAreaInsets
    }
    return BakeRootInsets(
      top: 0,
      left: 0,
      bottom: hasVisibleTabBar ? 0 : safeAreaInsets.bottom,
      right: 0
    )
  }

  static func effectiveSafeFrame(boundsSize: CGSize, insets: BakeRootInsets) -> CGRect {
    let w = max(0, boundsSize.width - insets.left - insets.right)
    let h = max(0, boundsSize.height - insets.top - insets.bottom)
    return CGRect(x: insets.left, y: insets.top, width: w, height: h)
  }

  static func initialViewportSize(
    rawSize: CGSize,
    effectiveInsets: BakeRootInsets,
    fitsContent: Bool,
    screenHeight: CGFloat
  ) -> CGSize {
    var sz = CGSize(
      width: max(0, rawSize.width - effectiveInsets.left - effectiveInsets.right),
      height: max(0, rawSize.height - effectiveInsets.top - effectiveInsets.bottom)
    )
    if sz.width <= 0 { sz.width = rawSize.width }
    if sz.height <= 0 { sz.height = rawSize.height }
    if fitsContent && sz.height <= 2 {
      sz.height = max(screenHeight, 844)
    }
    return sz
  }

  static func effectiveViewportHeight(
    safeFrameHeight: CGFloat,
    fitsContent: Bool,
    screenHeight: CGFloat,
    hasPinnedTabBarInRoot: Bool,
    tabBarBottomInset: CGFloat,
    usesPageScrollView: Bool = false,
    adjustedTopInset: CGFloat = 0
  ) -> CGFloat {
    if fitsContent {
      return max(safeFrameHeight, max(screenHeight, 844))
    }
    let topInset = usesPageScrollView ? max(0, adjustedTopInset) : 0
    let bottomInset = hasPinnedTabBarInRoot ? max(0, tabBarBottomInset) : 0
    return max(0, safeFrameHeight - topInset - bottomInset)
  }

  static func viewportSizeChanged(
    next: CGSize,
    previous: CGSize,
    fitsContent: Bool,
    tolerance: CGFloat = 0.5
  ) -> Bool {
    if fitsContent {
      return abs(next.width - previous.width) > tolerance
    }
    return abs(next.width - previous.width) > tolerance
      || abs(next.height - previous.height) > tolerance
  }

  static func pageScrollBottomInset(
    contentInsetAdjustmentIsNever: Bool,
    scrollViewSafeAreaBottom: CGFloat,
    tabBarBottomInset: CGFloat
  ) -> CGFloat {
    let systemBottom = contentInsetAdjustmentIsNever ? 0 : scrollViewSafeAreaBottom
    return tabBarBottomInset - systemBottom
  }

  static func clampedFontScale(override: Float?, bodyPointSize: CGFloat) -> Float {
    if let override, override.isFinite, override > 0 {
      return min(max(override, 0.5), 4.0)
    }
    let raw = Float(bodyPointSize / 17.0)
    guard raw.isFinite, raw > 0 else { return 1.0 }
    return min(max(raw, 0.5), 4.0)
  }

  static func shouldDispatchScrollEvent(
    docOffset: CGPoint,
    visibleHeight: CGFloat,
    contentHeight: CGFloat,
    lastDispatchedX: CGFloat,
    lastDispatchedY: CGFloat,
    lastDispatchedH: CGFloat
  ) -> Bool {
    let maxScrollY = max(0, contentHeight - visibleHeight)
    let atEdge = docOffset.y <= 0.5 || docOffset.y >= maxScrollY - 0.5
    let moved = abs(docOffset.y - lastDispatchedY) >= 16.0
      || abs(docOffset.x - lastDispatchedX) >= 16.0
      || abs(visibleHeight - lastDispatchedH) >= 1.0
    return atEdge || moved
  }

  static func scrollEventPayload(docOffset: CGPoint, visibleHeight: CGFloat) -> [String: Any] {
    [
      "x": (Double(docOffset.x) * 100.0).rounded() / 100.0,
      "y": (Double(docOffset.y) * 100.0).rounded() / 100.0,
      "height": (Double(visibleHeight) * 100.0).rounded() / 100.0,
    ]
  }

  /// Pure coordinate calculation for hoisting a fixed view from `pageContentView` into the
  /// full-screen overlay container.
  static func computeFixedHoistedOriginOffset(
    rawFrame: CGRect,
    parentOffset: CGPoint,
    rootOrigin: CGPoint,
    hostHeight: CGFloat,
    isFixedPosition: Bool,
    isAccessibilityModal: Bool,
    allowLandscapeBottomAdjustment: Bool
  ) -> CGPoint {
    let xOffset = rootOrigin.x + parentOffset.x
    var yOffset = rootOrigin.y + parentOffset.y
    if allowLandscapeBottomAdjustment && isFixedPosition && isAccessibilityModal {
      let inPageY = rawFrame.minY + parentOffset.y
      // The page already ends at the bottom of the host. Only compensate for actual
      // overflow when moving a modal from a larger viewport into a shorter host.
      let overflow = rootOrigin.y + inPageY + rawFrame.height - hostHeight
      if rawFrame.height > 0 && inPageY >= rootOrigin.y && overflow > 0 {
        yOffset -= min(overflow, rootOrigin.y)
      }
    }
    return CGPoint(x: xOffset, y: yOffset)
  }

  /// Whether a root is the host's whole page, which covers all its bars leave `free`. Only then may a
  /// dark fixed layer dim those bars too. A smaller root is a card, and its layer ends at its edge.
  /// The free area ends at the keyboard only for a root that ends there too: the host made that page
  /// shorter. A card that reaches under the keyboard stays a card.
  static func coversFreeArea(root: CGRect, free: CGRect, keyboardTop: CGFloat) -> Bool {
    guard free.width > 0, free.height > 0 else { return false }
    let bottom = abs(root.maxY - keyboardTop) <= 0.5 ? min(free.maxY, keyboardTop) : free.maxY
    return root.minX <= free.minX + 0.5
      && root.minY <= free.minY + 0.5
      && root.maxX >= free.maxX - 0.5
      && root.maxY >= bottom - 0.5
  }

  static func needsFixedScrimHoist(
    rootOrigin: CGPoint,
    viewportBounds: CGSize,
    rootBounds: CGSize,
    hostBounds: CGSize,
    usesPageScrollView: Bool,
    pageScrollFrameMatchesRootBounds: Bool
  ) -> Bool {
    rootOrigin.y > 0.5
      || rootOrigin.x > 0.5
      || viewportBounds.width < hostBounds.width - 0.5
      || viewportBounds.height < hostBounds.height - 0.5
      || rootBounds.width < hostBounds.width - 0.5
      || (usesPageScrollView && !pageScrollFrameMatchesRootBounds)
  }

  /// Relative luminance in sRGB space (`0.2126 R + 0.7152 G + 0.0722 B`).
  static func relativeLuminance(red: CGFloat, green: CGFloat, blue: CGFloat) -> CGFloat {
    0.2126 * red + 0.7152 * green + 0.0722 * blue
  }

  /// Returns `true` when an opaque page background is dark enough to warrant light status bar / chrome.
  static func isDarkPageColor(red: CGFloat, green: CGFloat, blue: CGFloat) -> Bool {
    relativeLuminance(red: red, green: green, blue: blue) < 0.5
  }

  /// Checks whether a candidate child view's geometry covers the full viewport near the top.
  static func isOpaquePageBackgroundCandidate(
    frameInPage: CGRect,
    viewportWidth: CGFloat,
    viewportHeight: CGFloat
  ) -> Bool {
    guard viewportWidth > 1, viewportHeight > 1 else { return false }
    let minW = viewportWidth * 0.9
    let minH = viewportHeight * 0.75
    return frameInPage.minY <= 16.0
      && frameInPage.width >= minW
      && frameInPage.height >= minH
  }

  /// Pure predicate for whether a fixed view matches a dark full-viewport backdrop scrim.
  static func matchesFixedScrimMetrics(
    frame: CGRect,
    layoutFrame: CGRect,
    viewportWidth: CGFloat,
    viewportHeight: CGFloat,
    viewAlpha: CGFloat,
    allowZeroAlpha: Bool,
    bgRed: CGFloat,
    bgGreen: CGFloat,
    bgBlue: CGFloat,
    bgAlpha: CGFloat
  ) -> (effectiveAlpha: CGFloat, baseAlpha: CGFloat)? {
    if !allowZeroAlpha && viewAlpha <= 0.04 { return nil }
    let resolvedLayout = (layoutFrame.width > 0 || layoutFrame.height > 0) ? layoutFrame : frame
    let w = max(frame.width, resolvedLayout.width)
    let h = max(frame.height, resolvedLayout.height)
    guard w >= viewportWidth * 0.95, h >= viewportHeight * 0.95 else { return nil }
    guard bgAlpha >= 0.05 && bgAlpha <= 0.95 else { return nil }
    guard relativeLuminance(red: bgRed, green: bgGreen, blue: bgBlue) < 0.3 else { return nil }
    return (effectiveAlpha: bgAlpha * viewAlpha, baseAlpha: bgAlpha)
  }

  /// Whether a root view covers the full width and bottom of its host view controller.
  static func isScreenOf(
    frameInVC: CGRect,
    vcBoundsSize: CGSize,
    vcSafeAreaTop: CGFloat,
    fitsContent: Bool
  ) -> Bool {
    guard !fitsContent, vcBoundsSize.width > 0 else { return false }
    return abs(frameInVC.minX) <= 0.5
      && abs(frameInVC.width - vcBoundsSize.width) <= 0.5
      && abs(frameInVC.maxY - vcBoundsSize.height) <= 0.5
      && frameInVC.minY <= vcSafeAreaTop + 0.5
  }

  /// Resolves OS window `clientX/Y` and CSSOM View `pageX/Y` (`client + scrollOffset`) from a
  /// UIKit pointer location. When attached to a `UIWindow`, `pointInCoordView` is already in
  /// `UIWindow` coordinates on both the page and inside a hoisted `<Modal>` (matching
  /// `measureInWindow` and `getBoundingClientRect`); when detached (unit tests without a window),
  /// falls back to subtracting `pageViewportOrigin`. Per CSSOM View, viewport scroll is added for
  /// every element, including fixed views and dialogs/modals.
  static func resolvePointerCoords(
    pointInCoordView: CGPoint,
    hasWindow: Bool,
    pageViewportOrigin: CGPoint,
    scrollOffset: CGPoint
  ) -> (client: CGPoint, page: CGPoint) {
    let origin = hasWindow ? CGPoint.zero : pageViewportOrigin
    let client = CGPoint(x: pointInCoordView.x - origin.x, y: pointInCoordView.y - origin.y)
    let page = CGPoint(x: client.x + scrollOffset.x, y: client.y + scrollOffset.y)
    return (client, page)
  }

  /// Resolves OS window `clientX/Y` and `pageX/Y` for a tap on the hoisted top-band scrim backdrop
  /// (falling back to `rootWindowOrigin` when invoked synthetically without a valid gesture point).
  static func resolveTopBandScrimTapCoords(
    gestureLocationInWindow: CGPoint?,
    rootWindowOrigin: CGPoint,
    scrollOffset: CGPoint
  ) -> (client: CGPoint, page: CGPoint) {
    let client: CGPoint
    if let loc = gestureLocationInWindow, loc.x.isFinite, loc.y.isFinite {
      client = loc
    } else {
      client = rootWindowOrigin
    }
    let page = CGPoint(x: client.x + scrollOffset.x, y: client.y + scrollOffset.y)
    return (client, page)
  }

  /// Post-commit actions for `BakeNativeRootView` after a native document commit completes.
  /// Motion link sync must still run when `hostCalls == 0 && layoutMs == 0` if motion is active
  /// (e.g., an inline-only `opacity`/`transform` transition that holds Frame 0 at the previous
  /// applied value) or if an existing motion link needs to tear down after cancellation.
  static func postCommitActions(
    hostCalls: UInt32,
    layoutMs: Double,
    hasActiveMotion: Bool,
    hasMotionLink: Bool
  ) -> BakePostCommitActions {
    let didMutateHostOrLayout = hostCalls > 0 || layoutMs > 0
    return BakePostCommitActions(
      syncChrome: didMutateHostOrLayout,
      updateMotionLink: didMutateHostOrLayout || hasActiveMotion || hasMotionLink
    )
  }
}

/// Decisions made after a native commit finishes.
struct BakePostCommitActions: Equatable, Sendable {
  var syncChrome: Bool
  var updateMotionLink: Bool
}

/// Single keyboard lifecycle event descriptor emitted to JS.
struct BakeKeyboardEventSpec: Equatable, Sendable {
  var state: String
  var height: CGFloat
  var targetHeight: CGFloat
  var progress: Double
  var durationMs: Double
  var visible: Bool = false
  var frameInWindow: CGRect = .zero
}

/// Transition plan produced when a keyboard frame change arrives.
struct BakeKeyboardTransitionPlan: Equatable, Sendable {
  var showing: Bool
  var startHeight: CGFloat
  var targetHeight: CGFloat
  var startFrame: CGRect
  var targetFrame: CGRect
  var durationMs: Double
  var interruptingEndEvent: BakeKeyboardEventSpec?
  var willEvent: BakeKeyboardEventSpec?
  var immediateDidEvent: BakeKeyboardEventSpec?
}

/// Output of one display-link animation tick during a keyboard transition.
struct BakeKeyboardAnimationStep: Equatable, Sendable {
  var done: Bool
  var fraction: Double
  var renderedHeight: CGFloat
  var renderedFrame: CGRect
  var event: BakeKeyboardEventSpec
}

/// Keyboard overlap and transition phases.
enum BakeKeyboardAvoidanceLogic {
  /// Computes keyboard overlap in view coordinates (`max(0, refMaxY - kbMinY)`).
  static func computeOverlap(keyboardMinYInView: CGFloat, referenceMaxY: CGFloat) -> CGFloat {
    max(0, referenceMaxY - keyboardMinYInView)
  }

  /// Computes keyboard overlap against `surfaceFrameInWindow` in OS window coordinates.
  /// Returns 0 when the keyboard does not overlap the surface (including an embedded card
  /// positioned above the keyboard or beside a floating iPad keyboard).
  static func computeSurfaceOverlap(
    surfaceFrameInWindow: CGRect,
    keyboardFrameInWindow: CGRect
  ) -> CGFloat {
    guard surfaceFrameInWindow.height > 0, keyboardFrameInWindow.height > 0 else { return 0 }
    if surfaceFrameInWindow.width > 0 && keyboardFrameInWindow.width > 0 {
      if surfaceFrameInWindow.maxX <= keyboardFrameInWindow.minX
        || keyboardFrameInWindow.maxX <= surfaceFrameInWindow.minX
      {
        return 0
      }
    }
    if keyboardFrameInWindow.maxY <= surfaceFrameInWindow.minY {
      return 0
    }
    let raw = surfaceFrameInWindow.maxY - keyboardFrameInWindow.minY
    return min(surfaceFrameInWindow.height, max(0, raw))
  }

  /// Decides OS keyboard visibility from the screen-space keyboard frame and screen/window bounds
  /// rather than from overlap with an embedded card (matching nitro-ui's `HybridKeyboard.swift`).
  static func isKeyboardVisibleOnScreen(
    keyboardScreenRect: CGRect,
    referenceBounds: CGRect
  ) -> Bool {
    guard keyboardScreenRect.width > 0.5, keyboardScreenRect.height > 0.5 else { return false }
    guard referenceBounds.width > 0.5, referenceBounds.height > 0.5 else {
      return keyboardScreenRect.height > 0.5
    }
    let intersection = referenceBounds.intersection(keyboardScreenRect)
    return !intersection.isNull && intersection.height > 0.5 && intersection.width > 0.5
  }

  /// Converts a screen-space rectangle (`UIResponder.keyboardFrameEndUserInfoKey`) into a
  /// window's local coordinates when the window is offset on screen (iPad Stage Manager / Slide Over).
  static func convertScreenRectToWindow(
    screenRect: CGRect,
    windowFrameInScreen: CGRect
  ) -> CGRect {
    CGRect(
      x: screenRect.origin.x - windowFrameInScreen.origin.x,
      y: screenRect.origin.y - windowFrameInScreen.origin.y,
      width: screenRect.size.width,
      height: screenRect.size.height
    )
  }

  static func framesNearlyEqual(_ a: CGRect, _ b: CGRect, tolerance: CGFloat = 0.5) -> Bool {
    abs(a.origin.x - b.origin.x) < tolerance
      && abs(a.origin.y - b.origin.y) < tolerance
      && abs(a.size.width - b.size.width) < tolerance
      && abs(a.size.height - b.size.height) < tolerance
  }

  static func interpolateFrame(from start: CGRect, to target: CGRect, fraction: CGFloat) -> CGRect {
    CGRect(
      x: start.origin.x + (target.origin.x - start.origin.x) * fraction,
      y: start.origin.y + (target.origin.y - start.origin.y) * fraction,
      width: start.size.width + (target.size.width - start.size.width) * fraction,
      height: start.size.height + (target.size.height - start.size.height) * fraction
    )
  }

  /// Plans the keyboard transition phase sequence (`willShow`/`didShow`/`willHide`/`didHide`)
  /// ensuring paired start/end events across duplicate notifications, zero-overlap embedded cards,
  /// and mid-flight reversals.
  static func planTransition(
    inFlight: Bool,
    currentRenderedH: CGFloat,
    animTargetH: CGFloat,
    targetH: CGFloat,
    duration: Double,
    currentVisible: Bool? = nil,
    animTargetVisible: Bool? = nil,
    targetVisible: Bool? = nil,
    currentFrame: CGRect = .zero,
    animTargetFrame: CGRect = .zero,
    targetFrame: CGRect = .zero
  ) -> BakeKeyboardTransitionPlan? {
    let resolvedCurrentVisible = currentVisible ?? (currentRenderedH > 0.5)
    let resolvedAnimTargetVisible = animTargetVisible ?? (animTargetH > 0.5)
    let resolvedTargetVisible = targetVisible ?? (targetH > 0.5)
    let refH = inFlight ? animTargetH : currentRenderedH
    let refVisible = inFlight ? resolvedAnimTargetVisible : resolvedCurrentVisible
    let refFrame = inFlight ? animTargetFrame : currentFrame
    let heightChanged = abs(targetH - refH) >= 0.5
    let visibleChanged = resolvedTargetVisible != refVisible
    let frameChanged = resolvedTargetVisible && !framesNearlyEqual(targetFrame, refFrame)
    if !heightChanged && !visibleChanged && !frameChanged {
      return nil
    }
    let showing = resolvedTargetVisible
    let wasShowing = resolvedAnimTargetVisible
    let startH = currentRenderedH
    let startFrame = currentFrame
    let durMs = max(0.0, duration) * 1000.0
    let reportedFrame = showing
      ? targetFrame
      : CGRect(x: targetFrame.minX, y: targetFrame.minY, width: targetFrame.width, height: 0)

    var interruptingEnd: BakeKeyboardEventSpec?
    if inFlight && showing != wasShowing {
      interruptingEnd = BakeKeyboardEventSpec(
        state: wasShowing ? "didShow" : "didHide",
        height: startH,
        targetHeight: startH,
        progress: wasShowing ? 1.0 : 0.0,
        durationMs: 0.0,
        visible: wasShowing,
        frameInWindow: startFrame
      )
    }

    var willEvent: BakeKeyboardEventSpec?
    if !inFlight || showing != wasShowing {
      // Keep `visible: true` when an animated hide starts from a non-zero overlap so
      // KeyboardAwareScrollView can interpolate its restoration instead of snapping.
      let willVisible = showing || (duration > 0.01 && startH > 0.5)
      willEvent = BakeKeyboardEventSpec(
        state: showing ? "willShow" : "willHide",
        height: duration > 0.01 ? startH : targetH,
        targetHeight: targetH,
        progress: duration > 0.01 ? (showing ? 0.0 : 1.0) : (showing ? 1.0 : 0.0),
        durationMs: durMs,
        visible: willVisible,
        frameInWindow: reportedFrame
      )
    }

    var immediateDid: BakeKeyboardEventSpec?
    if duration <= 0.01 || abs(targetH - startH) < 0.5 {
      immediateDid = BakeKeyboardEventSpec(
        state: showing ? "didShow" : "didHide",
        height: targetH,
        targetHeight: targetH,
        progress: showing ? 1.0 : 0.0,
        durationMs: 0.0,
        visible: showing,
        frameInWindow: reportedFrame
      )
    }

    return BakeKeyboardTransitionPlan(
      showing: showing,
      startHeight: startH,
      targetHeight: targetH,
      startFrame: startFrame,
      targetFrame: reportedFrame,
      durationMs: durMs,
      interruptingEndEvent: interruptingEnd,
      willEvent: willEvent,
      immediateDidEvent: immediateDid
    )
  }

  /// Computes one animation tick for a keyboard transition. Returns `nil` when sampling a
  /// presentation layer that has not yet moved (`fraction == 0`).
  static func computeAnimationStep(
    startH: CGFloat,
    targetH: CGFloat,
    showing: Bool,
    elapsed: Double,
    duration: Double,
    presentationY: CGFloat?,
    durationMs: Double,
    startFrame: CGRect = .zero,
    targetFrame: CGRect = .zero
  ) -> BakeKeyboardAnimationStep? {
    let clampedElapsed = max(0, elapsed)
    let done = duration <= 0 || clampedElapsed >= duration
    var fraction = duration > 0 ? min(1.0, clampedElapsed / duration) : 1.0
    if !done, let presentationY {
      let span = targetH - startH
      if abs(span) > 0.0001 {
        fraction = min(1.0, max(0.0, Double((presentationY - startH) / span)))
      }
      if fraction == 0 { return nil }
    }
    let rendered = startH + (targetH - startH) * CGFloat(fraction)
    let renderedFrame = done
      ? targetFrame
      : interpolateFrame(from: startFrame, to: targetFrame, fraction: CGFloat(fraction))
    let event = BakeKeyboardEventSpec(
      state: done ? (showing ? "didShow" : "didHide") : "move",
      height: rendered,
      targetHeight: targetH,
      progress: showing ? fraction : 1.0 - fraction,
      durationMs: done ? 0 : durationMs,
      visible: done ? showing : (showing || rendered > 0.5),
      frameInWindow: renderedFrame
    )
    return BakeKeyboardAnimationStep(
      done: done,
      fraction: fraction,
      renderedHeight: rendered,
      renderedFrame: renderedFrame,
      event: event
    )
  }

  static func makeEventPayload(
    state: String,
    height: CGFloat,
    targetHeight: CGFloat,
    bottomInset: CGFloat,
    progress: Double,
    durationMs: Double,
    visible: Bool? = nil
  ) -> [String: Any] {
    let resolvedVisible = visible ?? (height > 0.5 || (state == "willShow" && targetHeight > 0.5))
    return [
      "state": state,
      "height": (Double(max(0, height)) * 100.0).rounded() / 100.0,
      "targetHeight": (Double(max(0, targetHeight)) * 100.0).rounded() / 100.0,
      "bottomInset": (Double(max(0, bottomInset)) * 100.0).rounded() / 100.0,
      "progress": (min(1.0, max(0.0, progress)) * 1000.0).rounded() / 1000.0,
      "duration": (max(0.0, durationMs) * 100.0).rounded() / 100.0,
      "visible": resolvedVisible,
    ]
  }
}
