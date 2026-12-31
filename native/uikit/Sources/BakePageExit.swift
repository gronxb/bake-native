/// Where a page that disappears goes. When the host sets a new list with an animation, UIKit takes the old pages out,
/// but keeps this one under the page that comes until the end (iOS 27.2). That list looks like the one of a push, so
/// what lay under this page before decides.
enum BakePageExit: Equatable {
  /// Another page or a modal covers it, and it stays in the stack.
  case covered
  /// A page of ours comes to the front. It sets the bar itself.
  case toOurs
  /// A page of the host comes to the front. `rootStays`: the root's own screen is that page or lies under it.
  case toHost(rootStays: Bool)

  /// `pages`: the list as UIKit gives it now. `front`: the page that comes, nil when UIKit names none. `before`: the
  /// pages under this one when it opened. `rootWasUnder`: the root's own screen was one of them; it can be freed by now.
  static func of<Page: Equatable>(
    _ page: Page, in pages: [Page], front: Page?, frontIsOurs: Bool, before: [Page], root: Page?, rootWasUnder: Bool,
    isMovingFromParent: Bool
  ) -> BakePageExit {
    let place = front.flatMap { pages.firstIndex(of: $0) }
    let own = pages.firstIndex(of: page)
    let isUnder = place.flatMap { place in own.map { place < $0 } } ?? false
    let rootPlace = root.flatMap { pages.firstIndex(of: $0) }
    let isBack = front.map(before.contains) ?? false
    let isNewList = front != nil && !frontIsOurs && rootWasUnder && rootPlace == nil
    guard isMovingFromParent || own == nil || isUnder || isBack || isNewList else { return .covered }
    if frontIsOurs { return .toOurs }
    // The root can still be in the list, but above the page that comes.
    return .toHost(rootStays: rootPlace.map { $0 <= place ?? $0 } ?? false)
  }
}
