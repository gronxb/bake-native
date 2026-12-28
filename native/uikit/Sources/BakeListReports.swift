import CoreGraphics

/// What a list told the core and JavaScript, so that each change is told once. Differences up to 0.01 are none.
internal struct BakeListReports {
  private(set) var offset: CGPoint = .zero
  /// The core counts with its own guess of the offset: the app asked for one, or the list is new. It has to hear where
  /// the list is, also when that is no other offset.
  var owesOffset = true
  private(set) var contentSize = CGSize(width: -1, height: -1)
  private var slots: [ObjectIdentifier: (row: Int, origin: CGPoint)] = [:]
  private var event: BakeListScrollEvent?

  /// Whether `next` is another offset. The core hears of it then, and the list has it from now on.
  mutating func offsetChanged(to next: CGPoint) -> Bool {
    guard Self.differ(offset, next) else { return false }
    offset = next
    owesOffset = false
    return true
  }

  /// Whether the core has to hear an offset that is not another one. It does now.
  mutating func paysOffset() -> Bool {
    defer { owesOffset = false }
    return owesOffset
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
