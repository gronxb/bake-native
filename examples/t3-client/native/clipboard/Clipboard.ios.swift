// The `Clipboard` system module on iOS: the general pasteboard as plain text. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Clipboard.native.ts next to this file; bake build generates ClipboardSpec. Copied into the app by
// `bake add clipboard` (registry/modules/clipboard); the app owns it.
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

/// `native.Clipboard.writeText(text)`, `.readText()`: the general pasteboard as plain text.
public final class ClipboardModule: ClipboardSpec {
  private let pasteboard: @MainActor () -> UIPasteboard

  /// `pasteboard`: the general pasteboard by default (tests pass a named one).
  public init(pasteboard: @escaping @MainActor () -> UIPasteboard = { .general }) {
    self.pasteboard = pasteboard
  }

  @MainActor public func writeText(text: String) async throws {
    pasteboard().string = text
  }

  @MainActor public func readText() async throws -> String? {
    let board = pasteboard()
    // `hasStrings` does not show the paste prompt; `string` does, and is nil when the user
    // denies it although the pasteboard holds text.
    guard board.hasStrings else { return nil }
    guard let text = board.string else {
      throw BakeNativeModuleError(code: "E_PERMISSION", "the user did not allow pasting from other apps")
    }
    return text
  }
}
#endif
