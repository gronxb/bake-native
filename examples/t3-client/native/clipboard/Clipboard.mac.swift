// The `Clipboard` system module on macOS: the general pasteboard as plain text. Contract: docs/content/docs/guides/system-modules.mdx.
// Spec: Clipboard.native.ts next to this file; bake build generates ClipboardSpec. Copied into the app by
// `bake add clipboard` (registry/modules/clipboard); the app owns it.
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

/// `native.Clipboard.writeText(text)`, `.readText()`: the general pasteboard as plain text.
public final class ClipboardModule: ClipboardSpec {
  private let pasteboard: @MainActor () -> NSPasteboard

  /// `pasteboard`: the general pasteboard by default (tests pass a named one).
  public init(pasteboard: @escaping @MainActor () -> NSPasteboard = { .general }) {
    self.pasteboard = pasteboard
  }

  @MainActor public func writeText(text: String) async throws {
    let board = pasteboard()
    board.clearContents()
    guard board.setString(text, forType: .string) else { throw BakeNativeModuleError(code: "E_FAILED", "the pasteboard did not take the text") }
  }

  @MainActor public func readText() async throws -> String? {
    pasteboard().string(forType: .string)
  }
}
#endif
