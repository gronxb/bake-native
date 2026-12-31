import CoreGraphics

/// What a list told the core and JavaScript, so that each change is told once. Differences up to 0.01 are none.
internal struct BakeListReports {
  private(set) var offset: CGPoint = .zero
  private(set) var contentSize = CGSize(width: -1, height: -1)
  private var slots: [ObjectIdentifier: (row: Int, origin: CGPoint)] = [:]
  private var event: BakeListScrollEvent?

  private var visibleItems: [Int]?

  mutating func changedVisibleItems(in metrics: BakeListMetrics, at offset: CGFloat) -> [Int]? {
    guard metrics.viewportWidth > 0, metrics.viewportHeight > 0 else { return nil }
    let next = metrics.visibleItems(at: offset)
    guard visibleItems != next else { return nil }
    visibleItems = next
    return next
  }

  mutating func forgetVisibleItems() { visibleItems = nil }

  /// Whether `next` is another offset. The list has it from now on.
  mutating func offsetChanged(to next: CGPoint) -> Bool {
    defer { offset = next }
    return Self.differ(offset, next)
  }

  mutating func contentSizeChanged(to next: CGSize) -> Bool {
    guard Self.differ(CGPoint(x: contentSize.width, y: contentSize.height), CGPoint(x: next.width, y: next.height))
    else { return false }
    contentSize = next
    return true
  }

  /// A slot without a row has row -1.
  mutating func slotChanged(_ slot: ObjectIdentifier, row: Int, origin: CGPoint) -> Bool {
    if let last = slots[slot], last.row == row, !Self.differ(last.origin, origin) { return false }
    slots[slot] = (row, origin)
    return true
  }

  mutating func eventChanged(to next: BakeListScrollEvent) -> Bool {
    if let event, event.isClose(to: next) { return false }
    event = next
    return true
  }

  mutating func forget(_ slot: ObjectIdentifier) { slots.removeValue(forKey: slot) }
  mutating func forgetEvent() { event = nil }

  private static func differ(_ a: CGPoint, _ b: CGPoint) -> Bool { abs(a.x - b.x) > 0.01 || abs(a.y - b.y) > 0.01 }
}
