/// A row that stays, before and after a change of the data.
struct BakeListRowMove: Equatable {
  let from: Int
  let to: Int
}

/// What a collection view has to hear so that every kept row goes to its new place with its cell.
/// All other rows are only counted: the ones at the end are deleted or inserted.
struct BakeListRowChanges: Equatable {
  let moves: [BakeListRowMove]
  let deleted: [Int]
  let inserted: [Int]

  init(before: Int, after: Int, moves: [BakeListRowMove]) {
    self.moves = moves
    // UIKit pairs the rows that nobody names from top to bottom, so both sides need the same count.
    deleted = Self.last(before - after, of: before, without: Set(moves.map(\.from)))
    inserted = Self.last(after - before, of: after, without: Set(moves.map(\.to)))
  }

  private static func last(_ surplus: Int, of count: Int, without kept: Set<Int>) -> [Int] {
    guard surplus > 0 else { return [] }
    return Array((0..<count).reversed().lazy.filter { !kept.contains($0) }.prefix(surplus)).reversed()
  }

  /// `bound` is the slot and the row of each cell, `rows` the new row of each slot.
  /// Returns nil when a cell has no row of its own there.
  static func moves(bound: [(slot: Int, row: Int)], rows: [Int], count: Int) -> [BakeListRowMove]? {
    var taken = Set<Int>()
    var moves: [BakeListRowMove] = []
    for (slot, row) in bound {
      guard rows.indices.contains(slot), (0..<count).contains(rows[slot]), taken.insert(rows[slot]).inserted
      else { return nil }
      moves.append(BakeListRowMove(from: row, to: rows[slot]))
    }
    return moves
  }
}
