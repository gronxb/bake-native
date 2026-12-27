import CBakeNativeRust
import CoreGraphics
import Foundation

/// Where a scroll of the app ends. A scroll to a row ends at that row, and one to the end of the list at the
/// end, also when rows become another height on the way.
internal struct BakeListScrollGoal {
  enum Place: Equatable {
    case row(Int)
    case end
    /// An offset. It moves only with the content.
    case offset
  }

  /// UIKit's own animated scroll: 0.3 seconds on a cosine, measured on iOS 26.4.
  static let duration: TimeInterval = 0.3

  private(set) var place: Place
  /// The offset of the place now.
  private(set) var offset: CGFloat
  private var start: CGFloat
  /// The part of the way that is done, 0 to 1.
  private var done: CGFloat

  init(_ place: Place, offset: CGFloat, from start: CGFloat, animated: Bool) {
    self.place = place
    self.offset = offset
    self.start = start
    done = animated && start != offset ? 0 : 1
  }

  var isMoving: Bool { done < 1 }

  /// Where the list stands on its way.
  var current: CGFloat { isMoving ? start + (offset - start) * done : offset }

  /// `time` seconds after the start.
  mutating func move(to time: TimeInterval) {
    let part = min(1, max(0, time / Self.duration))
    done = max(done, part < 1 ? CGFloat(1 - cos(.pi * part)) / 2 : 1)
  }

  mutating func finish() { done = 1 }

  /// Heights or rows changed: the content moved by `delta` under the reader. The rest of the way leads from
  /// there to where the place is now, in the time that is left, so the list neither jumps nor starts again.
  /// A list that went past its place, because the content became shorter, is there: it does not scroll back.
  mutating func follow(_ list: BakeListMetrics, contentMovedBy delta: CGFloat) {
    let now = current + delta
    let left = offset - current
    offset = list.offset(of: place) ?? min(list.maxScroll, max(0, offset + delta))
    if isMoving && (offset - now) * left <= 0 { finish() }
    if isMoving { start = offset - (offset - now) / (1 - done) }
  }

  /// Rows came or went, and there are `count` now. `rows` is nil when that was at the end. What stays of a row that
  /// left, or of an end that is no longer one, is its offset. A list that `followsEnd` goes to its new end.
  mutating func rowsChanged(_ rows: BakeListRows?, count: Int = .max, followsEnd: Bool, hasSize: Bool = true) {
    if place == .end && followsEnd { return }
    place = place.after(rows, count: count, staysAtStart: rows?.atStart == true && hasSize && !isMoving)
  }
}

/// A scroll that the app asks for in a commit. Only the end of the commit knows where that is.
internal struct BakeListWish {
  let place: BakeListScrollGoal.Place
  /// The one of a scroll to an offset.
  var offset: CGPoint = .zero
}

/// The rule is in the core (`list_goal.rs`), which counts a row or one of `BAKE_LIST_GOAL_*`.
extension BakeListScrollGoal.Place {
  init(number: Int32) {
    switch number {
    case 0...: self = .row(Int(number))
    case BAKE_LIST_GOAL_END, BAKE_LIST_GOAL_PINNED: self = .end
    default: self = .offset
    }
  }

  var number: Int32 {
    switch self {
    case .row(let row): Int32(clamping: row)
    case .end: BAKE_LIST_GOAL_END
    case .offset: BAKE_LIST_GOAL_OFFSET
    }
  }

  func after(_ rows: BakeListRows?, count: Int, staysAtStart: Bool) -> Self {
    let edits = (rows?.edits ?? []).map { UInt32($0) }
    return Self(
      number: bake_native_list_goal_after_rows(number, edits, edits.count, UInt32(clamping: count), staysAtStart)
    )
  }
}

extension BakeListMetrics {
  /// How much of a row is not in view yet. A point has 2 or 3 pixels, so an offset loses less than half a point.
  static let viewEdge = CGFloat(bake_native_list_view_edge(0))

  /// Where `place` is with the heights known now. An offset has none.
  func offset(of place: BakeListScrollGoal.Place) -> CGFloat? {
    switch place {
    case .row(let row): scrollOffsetForIndex(row)
    case .end: maxScroll
    case .offset: nil
    }
  }

  /// What a scroll to `place` goes on to. A `stickyToBottom` list that comes to its end follows the end from now on.
  func started(_ place: BakeListScrollGoal.Place, at offset: CGFloat) -> BakeListScrollGoal.Place {
    .init(number: bake_native_list_goal_start(place.number, stickyToBottom, Float(offset), Float(maxScroll)))
  }

  func isOver(_ goal: BakeListScrollGoal) -> Bool {
    bake_native_list_goal_is_over(
      goal.place.number, goal.isMoving, Float(viewportExtent), hasItsHeights(at: goal.offset)
    )
  }
}

#if canImport(UIKit)
/// The scroll of the app in one list, from its call until the list is there and its rows have their heights.
@MainActor
internal final class BakeListAppScroll {
  private(set) var goal: BakeListScrollGoal?
  private var link: BakeNativeDisplayLink?
  /// The finger that was down when the scroll began, as in `onPressIn`. It ends the scroll only when it moves the list.
  private var hasOldTouch = false

  var isMoving: Bool { goal?.isMoving == true }

  /// `step` runs once per frame, after the goal's place for that frame is set.
  func start(_ goal: BakeListScrollGoal, isTouched: Bool, step: @escaping @MainActor () -> Void) {
    end()
    self.goal = goal
    hasOldTouch = isTouched
    guard goal.isMoving else { return }
    var began: TimeInterval?
    let link = BakeNativeDisplayLink { [weak self] link in
      let start = began ?? link.timestamp
      began = start
      self?.move(to: link.targetTimestamp - start)
      step()
    }
    link.add()
    self.link = link
  }

  /// Call in each frame. Whether a finger came down after the scroll began.
  func hasNewTouch(_ isTouched: Bool) -> Bool {
    if !isTouched { hasOldTouch = false }
    return isTouched && !hasOldTouch
  }

  func move(to time: TimeInterval) {
    goal?.move(to: time)
    if !isMoving { stop() }
  }

  func finish() {
    goal?.finish()
    stop()
  }

  func end() {
    goal = nil
    stop()
  }

  /// A finger, a fling or UIKit moved the list away from where this scroll has it.
  func endIfMoved(to offset: CGFloat) {
    if let goal, abs(goal.current - offset) > 1 { end() }
  }

  /// The list is there, and nothing in view moves the goal any more.
  func endIfDone(_ list: BakeListMetrics) {
    if let goal, !goal.isMoving, list.followsItsEnd || list.isOver(goal) { end() }
  }

  func follow(_ list: BakeListMetrics, contentMovedBy delta: CGFloat = 0) {
    goal?.follow(list, contentMovedBy: delta)
  }

  /// Rows came or went, and there are `count` now. A scroll goes on to the same row, also one that is there and
  /// waits for the heights of its rows. Such a one ends when its row left.
  func rowsChanged(_ rows: BakeListRows?, count: Int, in list: BakeListMetrics, flags: BakeListFlags? = nil) {
    endIfDone(list)
    goal?.rowsChanged(
      rows, count: count, followsEnd: (flags ?? list.flags).contains(.stickyToBottom), hasSize: list.viewportExtent > 0
    )
    if !isMoving && goal?.place == .offset { end() }
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }
}

extension BakeCollectionList {
  @discardableResult
  func scrollToIndex(_ index: Int, animated: Bool) -> CGPoint { scroll(to: .row(index), animated: animated) }

  @discardableResult
  func scrollToEnd(animated: Bool) -> CGPoint { scroll(to: .end, animated: animated) }

  @discardableResult
  func scrollToProgrammatic(_ target: CGPoint, animated: Bool) -> CGPoint {
    scroll(to: .offset, target, animated: animated)
  }
}
#endif
