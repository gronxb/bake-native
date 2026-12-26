/// Rows of a `<List>` that came or went, as the core reports them. `edits` has `at, removed, added` for
/// each run, in the old rows. The core also chose the row that keeps its place on the screen: it was
/// `oldRow` and is `newRow` now.
internal struct BakeListRows: Equatable, Sendable {
  let edits: [Int]
  let oldRow: Int
  let newRow: Int

  /// The list is at its start and stays there.
  var atStart: Bool { oldRow == -2 }
  var keepsRow: Bool { oldRow >= 0 }

  /// The new index of an old row, or nil when it went.
  func rowAfter(_ row: Int) -> Int? {
    var now = row
    for e in stride(from: 0, to: edits.count, by: 3) {
      if row < edits[e] { break }
      if row < edits[e] + edits[e + 1] { return nil }
      now += edits[e + 2] - edits[e + 1]
    }
    return now
  }

  /// Whether rows came or went between two old rows, or the `upper` one went. A row that is replaced or
  /// leaves its order went.
  func changeBetween(_ upper: Int, _ kept: Int) -> Bool {
    stride(from: 0, to: edits.count, by: 3).contains { edits[$0] <= kept && edits[$0] + edits[$0 + 1] > upper }
  }

  /// How many rows `before` become without a change behind the last edit.
  func countAfter(_ before: Int) -> Int {
    var count = before
    for e in stride(from: 0, to: edits.count, by: 3) { count += edits[e + 2] - edits[e + 1] }
    return max(0, count)
  }

  /// The values of the old rows at their new places: `fill` for a new row, and exactly `count` of them.
  func move<Value>(_ values: [Value], fill: Value, count: Int) -> [Value] {
    var moved: [Value] = []
    moved.reserveCapacity(count)
    var from = 0
    for e in stride(from: 0, to: edits.count, by: 3) {
      let at = min(max(from, edits[e]), values.count)
      moved.append(contentsOf: values[from..<at])
      moved.append(contentsOf: repeatElement(fill, count: edits[e + 2]))
      from = min(values.count, at + edits[e + 1])
    }
    moved.append(contentsOf: values[from...])
    if moved.count > count { moved.removeLast(moved.count - count) }
    moved.append(contentsOf: repeatElement(fill, count: count - moved.count))
    return moved
  }
}
