// The `Share` system module on macOS: the system share picker. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Share.native.ts next to this file; bake build generates ShareSpec. Copied into the app by
// `bake add share` (registry/modules/share); the app owns it.
// The async members are `@MainActor`: the generated glue calls them from a background task and
// Swift runs them on main; the result or error settles the JS promise once.
#if os(macOS)
#if canImport(BakeNativeApple)
import BakeNativeApple  // SwiftPM: the module's own target
#elseif canImport(BakeNativeKit)
import BakeNativeKit  // compiled into an app framework or package (bake build --xcframework, bake package)
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AppKit

/// `native.Share.share({ title?, text?, url? })`: the system share picker
/// (`NSSharingServicePicker`) under the view, resolving `{ action: "shared" }` when the user picks
/// a service and `{ action: "dismissed" }` when the menu closes without one.
public final class ShareModule: ShareSpec, BakeNativeAnchoredModule, @unchecked Sendable {  // mutable state on main only

  /// The view the picker opens under. `BakeNativeHostView` sets itself.
  @MainActor public weak var anchor: NSView?
  /// Shows the picker (tests replace it). Returns false when there is nothing to show it from.
  @MainActor public var present: @MainActor (NSSharingServicePicker, NSView?) -> Bool = ShareModule.showUnder

  /// The picker being shown and its delegate (AppKit holds neither).
  @MainActor private var active: (picker: NSSharingServicePicker, delegate: PickerDelegate)?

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
    var items: [Any] = []
    if let text = data.text, !text.isEmpty { items.append(text) }
    if let rawUrl = data.url, !rawUrl.isEmpty {
      let url = try Self.parseAbsoluteURL(rawUrl)
      items.append(url)
    }
    guard !items.isEmpty else { throw BakeNativeModuleError(code: "E_ARGUMENT", "nothing to share (give text or url)") }
    let picker = NSSharingServicePicker(items: items)
    return try await withCheckedThrowingContinuation { (done: CheckedContinuation<ShareOutcome, Error>) in
      if let previous = active {
        active = nil
        previous.delegate.finish(.dismissed)
      }
      let delegate = PickerDelegate(subject: data.title) { [weak self] action in
        self?.active = nil
        done.resume(returning: ShareOutcome(action: action))
      }
      picker.delegate = delegate
      active = (picker, delegate)
      if !present(picker, anchor) {
        active = nil
        done.resume(throwing: BakeNativeModuleError(code: "E_UNAVAILABLE", "no window to show the share picker in"))
      }
    }
  }

  @MainActor static func showUnder(_ picker: NSSharingServicePicker, _ anchor: NSView?) -> Bool {
    let validAnchor = anchor?.window == nil ? nil : anchor
    guard let view = validAnchor ?? NSApp.keyWindow?.contentView, view.window != nil else { return false }
    // Centered at the top of the visible part, as a toolbar share button would.
    let visible = view.visibleRect.isEmpty ? view.bounds : view.visibleRect
    let rect = NSRect(x: visible.midX, y: view.isFlipped ? visible.minY : visible.maxY - 1, width: 1, height: 1)
    picker.show(relativeTo: rect, of: view, preferredEdge: .minY)
    return true
  }

  /// The picker's delegate: settles with the user's choice (once).
  @MainActor final class PickerDelegate: NSObject, NSSharingServicePickerDelegate {
    private var done: ((ShareAction) -> Void)?
    private let subject: String?
    init(subject: String?, done: @escaping (ShareAction) -> Void) {
      self.subject = subject
      self.done = done
    }

    func finish(_ action: ShareAction) {
      let d = done
      done = nil
      d?(action)
    }

    nonisolated func sharingServicePicker(_ picker: NSSharingServicePicker, didChoose service: NSSharingService?) {
      nonisolated(unsafe) let service = service  // called on main
      MainActor.assumeIsolated {
        if let service, let subject { service.subject = subject }
        finish(service == nil ? .dismissed : .shared)
      }
    }
  }
}
#endif
