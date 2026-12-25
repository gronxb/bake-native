/// Which pages of a navigation stack need a back button that cannot pass a protected page. No UIKit in here.
struct BakeStackPage: Equatable {
  /// A page of a `ScreenStack`. The others belong to the host app.
  var isOurs: Bool
  var preventsDismiss = false
}

enum BakeBackButtonLogic {
  /// The pages, from the bottom to the top, whose back button runs our action: ours, from the first protected one on.
  static func withOwnAction(_ pages: [BakeStackPage]) -> [Int] {
    guard let first = pages.firstIndex(where: \.preventsDismiss) else { return [] }
    return (first..<pages.count).filter { pages[$0].isOurs }
  }

  /// The pages that give the page above them a back button without the long-press menu. That menu lists every page below
  /// and pops to any of them without a question. UIKit takes the button from the page below, so it starts one page lower.
  /// A page of the host is in here only while one of ours is right above it: ours puts it back when it leaves.
  static func withoutMenuAbove(_ pages: [BakeStackPage]) -> [Int] {
    guard let first = pages.firstIndex(where: \.preventsDismiss) else { return [] }
    return (max(first - 1, 0)..<pages.count).filter { pages[$0].isOurs || $0 + 1 < pages.count && pages[$0 + 1].isOurs }
  }
}
