/// Where a page that disappears goes. UIKit says it in several ways that do not always agree: with a new list of pages
/// the old page can be out of its controller already, or be still named in its list.
enum BakePageExit: Equatable {
  /// Another page or a modal covers it, and it stays in the stack.
  case covered
  /// A page of ours comes to the front. It sets the bar itself.
  case toOurs
  /// A page of the host comes to the front. `rootStays`: the root's own screen is that page or lies under it.
  case toHost(rootStays: Bool)

  /// `pages`: the list as UIKit gives it now, old or new. `front`: the page that comes, nil when UIKit names none.
  static func of<Page: Equatable>(
    _ page: Page, in pages: [Page], front: Page?, frontIsOurs: Bool, root: Page?, isMovingFromParent: Bool
  ) -> BakePageExit {
    let place = front.flatMap { pages.firstIndex(of: $0) }
    let own = pages.firstIndex(of: page)
    let isUnder = place.flatMap { place in own.map { place < $0 } } ?? false
    guard isMovingFromParent || own == nil || isUnder else { return .covered }
    if frontIsOurs { return .toOurs }
    // An old list still names a root that leaves too, but above the page that comes.
    let rootPlace = root.flatMap { pages.firstIndex(of: $0) }
    return .toHost(rootStays: rootPlace.map { $0 <= place ?? $0 } ?? false)
  }
}
