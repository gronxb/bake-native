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

  /// The text that UIKit itself writes into the back button for the page below. With the design of iOS 26 a page title
  /// alone gives only the arrow.
  static func text(ofButton buttonTitle: String?, ofPage pageTitle: String?, newDesign: Bool) -> String? {
    buttonTitle ?? (newDesign ? nil : pageTitle)
  }

  /// Whether UIKit draws the app with the design of iOS 26. [system] and [sdk] are major versions, the SDK is the one the
  /// app was built with (`DTPlatformVersion`), and [compatibility] is its `UIDesignRequiresCompatibility`.
  /// Apple: that key "displays the app as it looks when built against previous versions of the SDKs", and "the system
  /// ignores this key when you build for iOS 27 or later". So the SDK ends the key, not the system the app runs on.
  /// https://developer.apple.com/documentation/bundleresources/information-property-list/uidesignrequirescompatibility
  static func hasNewDesign(system: Int, sdk: Int?, compatibility: Bool) -> Bool {
    let sdk = sdk ?? 26 // Not told: the new design, unless the app asks for the old one.
    return system >= 26 && sdk >= 26 && !(compatibility && sdk < 27)
  }

  /// The major version in the text of an Info.plist: 26 for "26.4.1".
  static func major(_ version: String?) -> Int? {
    version.flatMap { Int($0.prefix { $0 != "." }) }
  }
}
