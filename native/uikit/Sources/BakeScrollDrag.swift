import CoreGraphics

/// Offsets are in the scroll view's coordinates, including content insets.
struct BakeScrollSnap {
  var interval: CGFloat = 0
  var paging = false
  var horizontal = false
  var reportsDrag = false

  func target(_ proposed: CGFloat, viewport: CGFloat, content: CGFloat, start: CGFloat, end: CGFloat) -> CGFloat {
    let step = interval > 0 ? interval : (paging ? viewport : 0)
    guard step > 0 else { return proposed }
    let limit = max(0, content + start + end - viewport)
    let position = min(limit, max(0, proposed + start))
    let previous = (position / step).rounded(.down) * step
    // A partial final page is reachable even when shorter than half a step.
    let next = min(limit, previous + step)
    return (position - previous < next - position ? previous : next) - start
  }
}

/// A new drag replaces any unfinished coast. Programmatic scrolls cannot start a lifecycle.
struct BakeScrollDrag {
  private enum Phase { case idle, dragging, released }
  private var phase = Phase.idle
  private(set) var snap = BakeScrollSnap()

  mutating func begin(_ options: BakeScrollSnap) -> String? {
    snap = options
    phase = .dragging
    return snap.reportsDrag ? "scrollbegindrag" : nil
  }

  // Keep the gesture's axis and event lifecycle, but use the grid in effect at lift.
  mutating func updateGrid(_ options: BakeScrollSnap) {
    guard phase == .dragging else { return }
    snap.interval = options.interval
    snap.paging = options.paging
  }

  mutating func lift() -> String? {
    guard phase == .dragging else { return nil }
    phase = .released
    return snap.reportsDrag ? "scrollenddrag" : nil
  }

  mutating func cancelPendingRest() {
    if phase == .released { self = BakeScrollDrag() }
  }

  mutating func settle() -> String? {
    guard phase == .released else { return nil }
    phase = .idle
    defer { snap = BakeScrollSnap() }
    return snap.reportsDrag ? "momentumscrollend" : nil
  }
}
