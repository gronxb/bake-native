// The `Share` system module on iOS: the system share sheet. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Share.native.ts next to this file; bake build generates ShareSpec. Copied into the app by
// `bake add share` (registry/modules/share); the app owns it.
// The async members are `@MainActor`: the generated glue calls them from a background task and
// Swift runs them on main; the result or error settles the JS promise once.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple  // SwiftPM: the module's own target
#elseif canImport(BakeNativeKit)
import BakeNativeKit  // compiled into an app framework or package (bake build --xcframework, bake package)
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import UIKit

/// `native.Share.share({ title?, text?, url? })`: the system share sheet
/// (`UIActivityViewController`), resolving `{ action: "shared" | "dismissed" }` when it closes.
public final class ShareModule: ShareSpec, BakeNativeAnchoredModule, @unchecked Sendable {  // mutable state on main only

  /// The view the sheet is presented over (its window's top view controller) and anchored to on
  /// iPad. `BakeNativeView` sets itself; without one, the key window.
  @MainActor public weak var anchor: UIView?
  /// Presents the sheet (tests replace it). Returns false when there is nothing to present from.
  @MainActor public var present: @MainActor (UIActivityViewController, UIView?) -> Bool = ShareModule.presentOverTop

  public init() {}

  private static func parseAbsoluteURL(_ raw: String) throws -> URL {
    guard let url = URL(string: raw),
          let scheme = url.scheme?.lowercased(), !scheme.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Share.share: \"\(raw)\" is not an absolute URL")
    }
    if (scheme == "http" || scheme == "https"), (url.host?.isEmpty ?? true) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "Share.share: \"\(raw)\" is not an absolute URL")
    }
    return url
  }

  @MainActor public func share(data: ShareContent) async throws -> ShareOutcome {
    var items: [any NSItemProviderWriting] = []
    if let text = data.text, !text.isEmpty { items.append(text as NSString) }
    if let rawUrl = data.url, !rawUrl.isEmpty {
      let url = try Self.parseAbsoluteURL(rawUrl)
      items.append(url as NSURL)
    }
    guard !items.isEmpty else { throw BakeNativeModuleError(code: "E_ARGUMENT", "nothing to share (give text or url)") }
    // The title is the items' metadata (the sheet's header), through a closure: no item source
    // object (an NSObject subclass) to write.
    let configuration = UIActivityItemsConfiguration(objects: items)
    let title = data.title
    configuration.metadataProvider = { key in key == .title ? title : nil }
    let sheet = UIActivityViewController(activityItemsConfiguration: configuration)
    return try await withCheckedThrowingContinuation { (done: CheckedContinuation<ShareOutcome, Error>) in
      // UIKit can call the handler more than once (an activity that finishes after the sheet
      // closed): the promise settles on the first call only.
      var settled = false
      sheet.completionWithItemsHandler = { _, completed, _, error in
        guard !settled else { return }
        settled = true
        if let error {
          done.resume(throwing: BakeNativeModuleError(code: "E_FAILED", error.localizedDescription))
        } else {
          done.resume(returning: ShareOutcome(action: completed ? .shared : .dismissed))
        }
      }
      if !present(sheet, anchor) {
        sheet.completionWithItemsHandler = nil
        done.resume(throwing: BakeNativeModuleError(code: "E_UNAVAILABLE", "no window to present the share sheet from"))
      }
    }
  }

  @MainActor static func presentOverTop(_ sheet: UIActivityViewController, _ anchor: UIView?) -> Bool {
    let anchor = anchor?.window == nil ? nil : anchor  // a view off screen anchors nothing
    let window = anchor?.window ?? UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .sorted { ($0.activationState == .foregroundActive ? 0 : 1) < ($1.activationState == .foregroundActive ? 0 : 1) }
      .flatMap(\.windows).first(where: \.isKeyWindow)
    guard var top = window?.rootViewController else { return false }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    // iPad: a popover, anchored to the view (centered) or the presenter's view.
    if let popover = sheet.popoverPresentationController {
      let source = anchor ?? top.view!
      popover.sourceView = source
      popover.sourceRect = CGRect(x: source.bounds.midX, y: source.bounds.midY, width: 1, height: 1)
      popover.permittedArrowDirections = []
    }
    top.present(sheet, animated: true)
    return true
  }
}

#endif
