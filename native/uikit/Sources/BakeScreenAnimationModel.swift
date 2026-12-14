import Foundation

/// Pure RNS v5 stack animation model, easing math, and preset tables.
///
/// Mirrors `software-mansion/react-native-screens` v5 (`core/containers/stack/animation`) and
/// BakeNative's Android `BakeScreenAnimationModel.kt` / `BakeScreenAnimationPresets.kt` with zero
/// UIKit dependencies so every curve, option parser, and timeline is unit-testable on macOS and iOS.
internal enum BakeScreenEasingName: String, CaseIterable, Sendable {
  case linear
  case easeIn
  case easeOut
  case easeInOut
  case standard
  case standardAccelerate
  case standardDecelerate
  case emphasized
  case emphasizedAccelerate
  case emphasizedDecelerate
  // Internal legacy curves used by built-in preset definitions (not accepted from JS).
  case accelerateDecelerate = "__accelerateDecelerate"
  case accelerateQuint = "__accelerateQuint"
  case decelerateQuint = "__decelerateQuint"

  static func fromPublicString(_ value: String) -> BakeScreenEasingName? {
    guard !value.hasPrefix("__") else { return nil }
    return BakeScreenEasingName(rawValue: value)
  }
}

internal enum BakeScreenEasing: Equatable, Sendable {
  case named(BakeScreenEasingName)
  case bezier(x1: Double, y1: Double, x2: Double, y2: Double)

  /// Evaluates the easing curve at normalized progress `t` in `[0, 1]`.
  func evaluate(_ t: Double) -> Double {
    let clamped = min(max(t, 0), 1)
    if clamped <= 0 { return 0 }
    if clamped >= 1 { return 1 }
    switch self {
    case .bezier(let x1, let y1, let x2, let y2):
      return Self.cubicBezier(clamped, x1: x1, y1: y1, x2: x2, y2: y2)
    case .named(let name):
      switch name {
      case .linear:
        return clamped
      case .easeIn:
        return Self.cubicBezier(clamped, x1: 0.42, y1: 0, x2: 1, y2: 1)
      case .easeOut:
        return Self.cubicBezier(clamped, x1: 0, y1: 0, x2: 0.58, y2: 1)
      case .easeInOut:
        return Self.cubicBezier(clamped, x1: 0.42, y1: 0, x2: 0.58, y2: 1)
      case .standard:
        return Self.cubicBezier(clamped, x1: 0.2, y1: 0, x2: 0, y2: 1)
      case .standardAccelerate:
        return Self.cubicBezier(clamped, x1: 0.3, y1: 0, x2: 1, y2: 1)
      case .standardDecelerate:
        return Self.cubicBezier(clamped, x1: 0, y1: 0, x2: 0, y2: 1)
      case .emphasized:
        // Material 3 emphasized two-segment cubic path (identical to AOSP fast_out_extra_slow_in):
        // M 0,0 C 0.05,0 0.133333,0.06 0.166666,0.4 C 0.208333,0.82 0.25,1 1,1
        return Self.emphasizedSpline(clamped)
      case .emphasizedAccelerate:
        return Self.cubicBezier(clamped, x1: 0.3, y1: 0, x2: 0.8, y2: 0.15)
      case .emphasizedDecelerate:
        return Self.cubicBezier(clamped, x1: 0.05, y1: 0.7, x2: 0.1, y2: 1)
      case .accelerateDecelerate:
        return (cos((clamped + 1.0) * .pi) / 2.0) + 0.5
      case .accelerateQuint:
        let t2 = clamped * clamped
        return t2 * t2 * clamped
      case .decelerateQuint:
        let inv = 1.0 - clamped
        let inv2 = inv * inv
        return 1.0 - inv2 * inv2 * inv
      }
    }
  }

  private static func cubicBezier(_ x: Double, x1: Double, y1: Double, x2: Double, y2: Double) -> Double {
    // Solve B_x(u) = x using Newton-Raphson with bisection fallback.
    func sample(_ u: Double, _ p1: Double, _ p2: Double) -> Double {
      let inv = 1.0 - u
      return 3.0 * inv * inv * u * p1 + 3.0 * inv * u * u * p2 + u * u * u
    }
    func slope(_ u: Double, _ p1: Double, _ p2: Double) -> Double {
      let inv = 1.0 - u
      return 3.0 * inv * inv * p1 + 6.0 * inv * u * (p2 - p1) + 3.0 * u * u * (1.0 - p2)
    }
    var lo = 0.0
    var hi = 1.0
    var u = x
    for _ in 0..<8 {
      let err = sample(u, x1, x2) - x
      if abs(err) < 1e-6 { return sample(u, y1, y2) }
      if err < 0 { lo = u } else { hi = u }
      let d = slope(u, x1, x2)
      if abs(d) < 1e-6 {
        u = (lo + hi) * 0.5
      } else {
        let next = u - err / d
        u = (next > lo && next < hi) ? next : (lo + hi) * 0.5
      }
    }
    for _ in 0..<12 {
      let mid = (lo + hi) * 0.5
      let err = sample(mid, x1, x2) - x
      if abs(err) < 1e-6 { return sample(mid, y1, y2) }
      if err < 0 { lo = mid } else { hi = mid }
    }
    return sample((lo + hi) * 0.5, y1, y2)
  }

  private static func emphasizedSpline(_ x: Double) -> Double {
    let splitX = 0.166666
    let splitY = 0.4
    if x <= splitX {
      let localX = x / splitX
      let y = cubicBezier(
        localX,
        x1: 0.05 / splitX,
        y1: 0.0 / splitY,
        x2: 0.133333 / splitX,
        y2: 0.06 / splitY
      )
      return y * splitY
    } else {
      let spanX = 1.0 - splitX
      let spanY = 1.0 - splitY
      let localX = (x - splitX) / spanX
      let y = cubicBezier(
        localX,
        x1: (0.208333 - splitX) / spanX,
        y1: (0.82 - splitY) / spanY,
        x2: (0.25 - splitX) / spanX,
        y2: (1.0 - splitY) / spanY
      )
      return splitY + y * spanY
    }
  }
}

internal enum BakeScreenLength: Equatable, Sendable {
  case dp(Double)
  case percent(Double)

  static let zero = BakeScreenLength.percent(0)

  func negated() -> BakeScreenLength {
    switch self {
    case .dp(let v): return .dp(-v)
    case .percent(let f): return .percent(-f)
    }
  }

  func resolve(axis: BakeScreenAxis, containerWidth: Double, containerHeight: Double, isRTL: Bool) -> Double {
    let pts: Double
    switch self {
    case .dp(let value):
      pts = value
    case .percent(let fraction):
      switch axis {
      case .x, .logicalX: pts = fraction * containerWidth
      case .y: pts = fraction * containerHeight
      }
    }
    return (axis == .logicalX && isRTL) ? -pts : pts
  }
}

internal enum BakeScreenPresetOption: String, CaseIterable, Sendable {
  case duration
  case easing
  case distance
}

internal enum BakeScreenPresetName: String, CaseIterable, Sendable {
  case `default` = "default"
  case none = "none"
  case fade = "fade"
  case slideFromRight = "slideFromRight"
  case slideFromLeft = "slideFromLeft"
  case slideFromBottom = "slideFromBottom"
  case slideFromTop = "slideFromTop"
  case fadeFromBottom = "fadeFromBottom"
  case fadeFromTop = "fadeFromTop"
  case iosFromRight = "iosFromRight"
  case iosFromLeft = "iosFromLeft"

  var allowedOptions: Set<BakeScreenPresetOption> {
    switch self {
    case .default, .none:
      return []
    case .fade, .slideFromRight, .slideFromLeft, .slideFromBottom, .slideFromTop, .iosFromRight, .iosFromLeft:
      return [.duration, .easing]
    case .fadeFromBottom, .fadeFromTop:
      return [.duration, .easing, .distance]
    }
  }
}

internal struct BakeScreenPresetOptions: Equatable, Sendable {
  var durationMs: Double?
  var easing: BakeScreenEasing?
  var distance: BakeScreenLength?

  static let none = BakeScreenPresetOptions()
}

internal enum BakeScreenAxis: Equatable, Sendable {
  case x
  case y
  case logicalX
}

internal enum BakeScreenZOrder: Equatable, Sendable {
  case under
  case over
}

internal enum BakeScreenViewProperty: Equatable, Sendable {
  case opacity
  case scale
}

internal enum BakeScreenEdge: Equatable, Sendable {
  case left, right, top, bottom, start, end

  func opposite() -> BakeScreenEdge {
    switch self {
    case .left: return .right
    case .right: return .left
    case .top: return .bottom
    case .bottom: return .top
    case .start: return .end
    case .end: return .start
    }
  }
}

internal struct BakeScreenTiming: Equatable, Sendable {
  let startMs: Double
  let durationMs: Double
  let easing: BakeScreenEasing

  var endMs: Double { startMs + durationMs }

  func scaled(_ factor: Double) -> BakeScreenTiming {
    BakeScreenTiming(
      startMs: (startMs * factor).rounded(),
      durationMs: (durationMs * factor).rounded(),
      easing: easing
    )
  }

  func withEasing(_ easing: BakeScreenEasing) -> BakeScreenTiming {
    BakeScreenTiming(startMs: startMs, durationMs: durationMs, easing: easing)
  }

  func progress(at timeMs: Double) -> Double {
    if durationMs <= 0 {
      return timeMs < startMs ? 0 : 1
    }
    return min(max((timeMs - startMs) / durationMs, 0), 1)
  }
}

internal enum BakeScreenTrack: Equatable, Sendable {
  case translate(axis: BakeScreenAxis, from: BakeScreenLength, to: BakeScreenLength, timing: BakeScreenTiming)
  case property(property: BakeScreenViewProperty, from: Double, to: Double, timing: BakeScreenTiming)
  case dim(from: Double, to: Double, timing: BakeScreenTiming)

  var timing: BakeScreenTiming {
    switch self {
    case .translate(_, _, _, let t), .property(_, _, _, let t), .dim(_, _, let t):
      return t
    }
  }

  func withTiming(_ timing: BakeScreenTiming) -> BakeScreenTrack {
    switch self {
    case .translate(let axis, let from, let to, _):
      return .translate(axis: axis, from: from, to: to, timing: timing)
    case .property(let prop, let from, let to, _):
      return .property(property: prop, from: from, to: to, timing: timing)
    case .dim(let from, let to, _):
      return .dim(from: from, to: to, timing: timing)
    }
  }
}

internal struct BakeScreenTimeline: Equatable, Sendable {
  let tracks: [BakeScreenTrack]
  let durationMs: Double

  func withEasing(_ easing: BakeScreenEasing) -> BakeScreenTimeline {
    BakeScreenTimeline(
      tracks: tracks.map { $0.withTiming($0.timing.withEasing(easing)) },
      durationMs: durationMs
    )
  }

  static func `static`(_ durationMs: Double) -> BakeScreenTimeline {
    BakeScreenTimeline(tracks: [], durationMs: durationMs)
  }
}

internal struct BakeScreenTransitionTimeline: Equatable, Sendable {
  let enter: BakeScreenTimeline
  let exit: BakeScreenTimeline
  let exitZOrder: BakeScreenZOrder

  var durationMs: Double { max(enter.durationMs, exit.durationMs) }

  func scaled(_ factor: Double) -> BakeScreenTransitionTimeline {
    if enter.tracks.isEmpty && exit.tracks.isEmpty {
      return Self.static(max((durationMs * factor).rounded(), 1), exitZOrder: exitZOrder)
    }
    return Self.of(
      enterTracks: enter.tracks.map { $0.withTiming($0.timing.scaled(factor)) },
      exitTracks: exit.tracks.map { $0.withTiming($0.timing.scaled(factor)) },
      exitZOrder: exitZOrder
    )
  }

  func withEasing(_ easing: BakeScreenEasing) -> BakeScreenTransitionTimeline {
    BakeScreenTransitionTimeline(
      enter: enter.withEasing(easing),
      exit: exit.withEasing(easing),
      exitZOrder: exitZOrder
    )
  }

  static func of(
    enterTracks: [BakeScreenTrack],
    exitTracks: [BakeScreenTrack],
    exitZOrder: BakeScreenZOrder
  ) -> BakeScreenTransitionTimeline {
    let maxEnd = (enterTracks + exitTracks).map(\.timing.endMs).max() ?? 0
    let durationMs = max(maxEnd, 1)
    return BakeScreenTransitionTimeline(
      enter: BakeScreenTimeline(tracks: enterTracks, durationMs: durationMs),
      exit: BakeScreenTimeline(tracks: exitTracks, durationMs: durationMs),
      exitZOrder: exitZOrder
    )
  }

  static func `static`(_ durationMs: Double, exitZOrder: BakeScreenZOrder) -> BakeScreenTransitionTimeline {
    BakeScreenTransitionTimeline(
      enter: .static(durationMs),
      exit: .static(durationMs),
      exitZOrder: exitZOrder
    )
  }
}

internal struct BakeScreenPresetDefinition: Equatable, Sendable {
  let push: BakeScreenTransitionTimeline
  let pop: BakeScreenTransitionTimeline

  var referenceDurationMs: Double { max(push.durationMs, pop.durationMs) }

  func retimed(_ durationMs: Double) -> BakeScreenPresetDefinition {
    let ref = referenceDurationMs
    guard ref > 0, durationMs.isFinite, durationMs > 0 else { return self }
    let factor = durationMs / ref
    guard factor.isFinite, factor > 0 else { return self }
    return BakeScreenPresetDefinition(push: push.scaled(factor), pop: pop.scaled(factor))
  }

  func withEasing(_ easing: BakeScreenEasing) -> BakeScreenPresetDefinition {
    BakeScreenPresetDefinition(push: push.withEasing(easing), pop: pop.withEasing(easing))
  }
}

/// Parses RNS v5 preset options (`duration`, `easing`, `distance`) from a template context dict.
/// Returns `nil` when an option is disallowed for `preset` or malformed (signaling fallback to `default`).
private let maxScreenDurationMs = 600_000.0

internal func parseBakeScreenPresetOptions(
  preset: BakeScreenPresetName,
  context: [String: Any]
) -> BakeScreenPresetOptions? {
  var options = BakeScreenPresetOptions()
  for option in BakeScreenPresetOption.allCases {
    guard let raw = context[option.rawValue], !(raw is NSNull) else { continue }
    guard preset.allowedOptions.contains(option) else { return nil }
    switch option {
    case .duration:
      guard let ms = parseNumber(raw), ms.isFinite, ms > 0 else { return nil }
      options.durationMs = min(max(ms.rounded(), 1), maxScreenDurationMs)
    case .easing:
      guard let easing = parseEasing(raw) else { return nil }
      options.easing = easing
    case .distance:
      guard let distance = parseDistance(raw) else { return nil }
      options.distance = distance
    }
  }
  return options
}

private func parseNumber(_ raw: Any) -> Double? {
  if raw is Bool { return nil }
  if let num = raw as? NSNumber {
    if CFGetTypeID(num) == CFBooleanGetTypeID() { return nil }
    return num.doubleValue
  }
  if let d = raw as? Double { return d }
  if let i = raw as? Int { return Double(i) }
  return nil
}

private func parseEasing(_ raw: Any) -> BakeScreenEasing? {
  if let str = raw as? String {
    return BakeScreenEasingName.fromPublicString(str).map { .named($0) }
  }
  if let arr = raw as? [Any], arr.count == 4 {
    let nums = arr.compactMap(parseNumber)
    guard nums.count == 4, nums.allSatisfy(\.isFinite) else { return nil }
    let x1 = nums[0], y1 = nums[1], x2 = nums[2], y2 = nums[3]
    guard (0...1).contains(x1), (0...1).contains(x2) else { return nil }
    return .bezier(x1: x1, y1: y1, x2: x2, y2: y2)
  }
  return nil
}

private func parseDistance(_ raw: Any) -> BakeScreenLength? {
  if let dp = parseNumber(raw) {
    return (dp.isFinite && dp > 0) ? .dp(dp) : nil
  }
  if let str = raw as? String, str.hasSuffix("%") {
    let prefix = String(str.dropLast())
    guard let pct = Double(prefix), pct.isFinite, pct > 0 else { return nil }
    return .percent(pct / 100.0)
  }
  return nil
}

internal enum BakeScreenAnimationPresets {
  private static let fadeDurationMs = 150.0
  private static let riseDurationMs = 350.0
  private static let riseFadeDurationMs = 210.0
  private static let fallDurationMs = 250.0
  private static let fallFadeStartMs = 100.0
  private static let fallFadeDurationMs = 150.0
  private static let fadeEdgeDefaultDistance = BakeScreenLength.percent(0.08)

  private static let slideDurationMs = 400.0
  private static let distanceFull = BakeScreenLength.percent(1.0)

  private static let iosDurationMs = 200.0
  private static let distanceParallax = BakeScreenLength.percent(0.3)
  private static let iosDimAlpha = 0.1

  private static let easingAccelDecel = BakeScreenEasing.named(.accelerateDecelerate)
  private static let easingAccelQuint = BakeScreenEasing.named(.accelerateQuint)
  private static let easingDecelQuint = BakeScreenEasing.named(.decelerateQuint)
  private static let easingLinear = BakeScreenEasing.named(.linear)

  /// Default UIKit-style pop timeline used when `replaceAnimation: 'pop'` replaces a screen that
  /// was pushed with the system `'default'` transition (since `setViewControllers` otherwise runs
  /// UIKit's push animation).
  static func defaultIosPopTimeline() -> BakeScreenTransitionTimeline {
    let easing = BakeScreenEasing.named(.emphasizedDecelerate)
    let durationMs = 350.0
    return popTimeline(
      [
        translationTrack(edge: .start, distance: distanceParallax, isAppearing: true, durationMs: durationMs, easing: easing),
        .dim(from: iosDimAlpha, to: 0, timing: BakeScreenTiming(startMs: 0, durationMs: durationMs, easing: easing)),
      ],
      [
        translationTrack(edge: .start, distance: distanceFull, isAppearing: false, durationMs: durationMs, easing: easing),
      ]
    )
  }

  /// Resolves an animated RNS v5 preset into its timeline definition.
  /// Returns `nil` for `default`, `none`, or malformed options (falling back to UIKit default).
  static func resolveAnimated(
    name: BakeScreenPresetName,
    context: [String: Any]
  ) -> BakeScreenPresetDefinition? {
    guard name != .default, name != .none else { return nil }
    guard let options = parseBakeScreenPresetOptions(preset: name, context: context) else { return nil }
    var definition = baseDefinition(name: name, options: options)
    if let durationMs = options.durationMs {
      definition = definition.retimed(durationMs)
    }
    if let easing = options.easing {
      definition = definition.withEasing(easing)
    }
    return definition
  }

  private static func baseDefinition(
    name: BakeScreenPresetName,
    options: BakeScreenPresetOptions
  ) -> BakeScreenPresetDefinition {
    switch name {
    case .default, .none:
      return BakeScreenPresetDefinition(
        push: .static(20, exitZOrder: .under),
        pop: .static(20, exitZOrder: .over)
      )
    case .fade:
      let enter = [opacityTrack(from: 0, to: 1, durationMs: fadeDurationMs, easing: easingAccelDecel)]
      let exit = [opacityTrack(from: 1, to: 0, durationMs: fadeDurationMs, easing: easingAccelDecel)]
      return BakeScreenPresetDefinition(push: pushTimeline(enter, exit), pop: popTimeline(enter, exit))
    case .fadeFromBottom:
      return fadeFromPreset(edge: .bottom, distance: options.distance)
    case .fadeFromTop:
      return fadeFromPreset(edge: .top, distance: options.distance)
    case .slideFromRight:
      return slideFromPreset(edge: .right)
    case .slideFromLeft:
      return slideFromPreset(edge: .left)
    case .slideFromBottom:
      return slideFromPreset(edge: .bottom)
    case .slideFromTop:
      return slideFromPreset(edge: .top)
    case .iosFromRight:
      return iosFromPreset(edge: .right)
    case .iosFromLeft:
      return iosFromPreset(edge: .left)
    }
  }

  private static func fadeFromPreset(edge: BakeScreenEdge, distance: BakeScreenLength?) -> BakeScreenPresetDefinition {
    let travel = distance ?? fadeEdgeDefaultDistance
    return BakeScreenPresetDefinition(
      push: pushTimeline(
        [
          opacityTrack(from: 0, to: 1, durationMs: riseFadeDurationMs, easing: easingDecelQuint),
          translationTrack(edge: edge, distance: travel, isAppearing: true, durationMs: riseDurationMs, easing: easingDecelQuint),
        ],
        []
      ),
      pop: popTimeline(
        [],
        [
          opacityTrack(from: 1, to: 0, durationMs: fallFadeDurationMs, easing: easingLinear, startMs: fallFadeStartMs),
          translationTrack(edge: edge.opposite(), distance: travel, isAppearing: false, durationMs: fallDurationMs, easing: easingAccelQuint),
        ]
      )
    )
  }

  private static func slideFromPreset(edge: BakeScreenEdge) -> BakeScreenPresetDefinition {
    switch edge {
    case .left, .right, .start, .end:
      return BakeScreenPresetDefinition(
        push: pushTimeline(
          [translationTrack(edge: edge, distance: distanceFull, isAppearing: true, durationMs: slideDurationMs, easing: easingAccelDecel)],
          [translationTrack(edge: edge, distance: distanceFull, isAppearing: false, durationMs: slideDurationMs, easing: easingAccelDecel)]
        ),
        pop: popTimeline(
          [translationTrack(edge: edge.opposite(), distance: distanceFull, isAppearing: true, durationMs: slideDurationMs, easing: easingAccelDecel)],
          [translationTrack(edge: edge.opposite(), distance: distanceFull, isAppearing: false, durationMs: slideDurationMs, easing: easingAccelDecel)]
        )
      )
    case .top, .bottom:
      return BakeScreenPresetDefinition(
        push: pushTimeline(
          [translationTrack(edge: edge, distance: distanceFull, isAppearing: true, durationMs: slideDurationMs, easing: easingAccelDecel)],
          []
        ),
        pop: popTimeline(
          [],
          [translationTrack(edge: edge.opposite(), distance: distanceFull, isAppearing: false, durationMs: slideDurationMs, easing: easingAccelDecel)]
        )
      )
    }
  }

  private static func iosFromPreset(edge: BakeScreenEdge) -> BakeScreenPresetDefinition {
    return BakeScreenPresetDefinition(
      push: pushTimeline(
        [translationTrack(edge: edge, distance: distanceFull, isAppearing: true, durationMs: iosDurationMs, easing: easingAccelDecel)],
        [
          translationTrack(edge: edge, distance: distanceParallax, isAppearing: false, durationMs: iosDurationMs, easing: easingAccelDecel),
          .dim(from: 0, to: iosDimAlpha, timing: BakeScreenTiming(startMs: 0, durationMs: iosDurationMs, easing: easingAccelDecel)),
        ]
      ),
      pop: popTimeline(
        [
          translationTrack(edge: edge.opposite(), distance: distanceParallax, isAppearing: true, durationMs: iosDurationMs, easing: easingAccelDecel),
          .dim(from: iosDimAlpha, to: 0, timing: BakeScreenTiming(startMs: 0, durationMs: iosDurationMs, easing: easingAccelDecel)),
        ],
        [translationTrack(edge: edge.opposite(), distance: distanceFull, isAppearing: false, durationMs: iosDurationMs, easing: easingAccelDecel)]
      )
    )
  }

  private static func pushTimeline(_ enter: [BakeScreenTrack], _ exit: [BakeScreenTrack]) -> BakeScreenTransitionTimeline {
    .of(enterTracks: enter, exitTracks: exit, exitZOrder: .under)
  }

  private static func popTimeline(_ enter: [BakeScreenTrack], _ exit: [BakeScreenTrack]) -> BakeScreenTransitionTimeline {
    .of(enterTracks: enter, exitTracks: exit, exitZOrder: .over)
  }

  private static func translationTrack(
    edge: BakeScreenEdge,
    distance: BakeScreenLength,
    isAppearing: Bool,
    durationMs: Double,
    easing: BakeScreenEasing,
    startMs: Double = 0
  ) -> BakeScreenTrack {
    let axis: BakeScreenAxis
    switch edge {
    case .left, .right: axis = .x
    case .top, .bottom: axis = .y
    case .start, .end: axis = .logicalX
    }
    let towardEdge: BakeScreenLength
    switch edge {
    case .right, .bottom, .end: towardEdge = distance
    case .left, .top, .start: towardEdge = distance.negated()
    }
    let from = isAppearing ? towardEdge : .zero
    let to = isAppearing ? .zero : towardEdge.negated()
    return .translate(axis: axis, from: from, to: to, timing: BakeScreenTiming(startMs: startMs, durationMs: durationMs, easing: easing))
  }

  private static func opacityTrack(
    from: Double,
    to: Double,
    durationMs: Double,
    easing: BakeScreenEasing,
    startMs: Double = 0
  ) -> BakeScreenTrack {
    .property(property: .opacity, from: from, to: to, timing: BakeScreenTiming(startMs: startMs, durationMs: durationMs, easing: easing))
  }
}
