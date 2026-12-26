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
    switch place {
    case .row(let row): offset = list.scrollOffsetForIndex(row)
    case .end: offset = list.maxScroll
    case .offset: offset = min(list.maxScroll, max(0, offset + delta))
    }
    if isMoving && (offset - now) * left <= 0 { finish() }
    if isMoving { start = offset - (offset - now) / (1 - done) }
  }

  /// Rows came or went, and there are `count` now. `rows` is nil when that was at the end. What stays of a row that
  /// left, or of an end that is no longer one, is its offset. A list that `followsEnd` goes to its new end.
  mutating func rowsChanged(_ rows: BakeListRows?, count: Int = .max, followsEnd: Bool) {
    switch place {
    case .row(let row):
      let now = rows.map { $0.rowAfter(row) } ?? row
      place = now.flatMap { $0 < count ? .row($0) : nil } ?? .offset
    case .end: if !followsEnd { place = .offset }
    case .offset: break
    }
  }
}

#if canImport(UIKit)
/// The scroll of the app in one list, from its call until the list is there and its rows have their heights.
@MainActor
internal final class BakeListAppScroll {
  private(set) var goal: BakeListScrollGoal?
  private var link: BakeNativeDisplayLink?

  var isMoving: Bool { goal?.isMoving == true }

  /// `step` runs once per frame, after the goal's place for that frame is set.
  func start(_ goal: BakeListScrollGoal, step: @escaping @MainActor () -> Void) {
    end()
    self.goal = goal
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
    if let goal, !goal.isMoving, list.followsItsEnd || list.hasItsHeights(at: goal.offset) { end() }
  }

  func follow(_ list: BakeListMetrics, contentMovedBy delta: CGFloat = 0) {
    goal?.follow(list, contentMovedBy: delta)
  }

  /// Rows came or went, and there are `count` now. A scroll goes on to the same row, also one that is there and
  /// waits for the heights of its rows. Such a one ends when its row left.
  func rowsChanged(_ rows: BakeListRows?, count: Int, in list: BakeListMetrics, flags: BakeListFlags? = nil) {
    endIfDone(list)
    goal?.rowsChanged(rows, count: count, followsEnd: (flags ?? list.flags).contains(.stickyToBottom))
    if !isMoving && goal?.place == .offset { end() }
  }

  private func stop() {
    link?.invalidate()
    link = nil
  }
}
#endif
