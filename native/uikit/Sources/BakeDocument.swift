#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// The core's document of a root, and the only way to its pointer. The core calls the app while it works on the
/// document: it makes the app's views, gives them their size, commits. That code can close the root. So the document
/// is freed when the last function that uses it has returned. Never keep the pointer of `use` beyond the call.
@MainActor
final class BakeDocument {
  nonisolated(unsafe) private let pointer: OpaquePointer
  private let host: BakeUIKitHost
  private let content: UIView
  private let lookVersion: UnsafePointer<UInt64>
  /// How many functions use the document or its runtime right now.
  private(set) var uses = 0
  /// Runs once, when the outermost of these functions has returned.
  var whenUnused: (@MainActor () -> Void)?
  /// Runs once, right after the free.
  var whenFreed: (@MainActor () -> Void)?

  /// Takes over `pointer`, whose views go into `content` through `host`.
  init(_ pointer: OpaquePointer, host: BakeUIKitHost, content: UIView) {
    self.pointer = pointer
    self.host = host
    self.content = content
    lookVersion = bake_native_doc_page_look_version(pointer)
  }

  /// The document's own number, read in place without a call (`bake_native_doc_page_look_version`).
  /// It lives as long as the document, which only `deinit` frees: whoever can read this still holds it.
  var pageLookVersion: UInt64 { withExtendedLifetime(self) { lookVersion.pointee } }

  func use<T>(_ work: (OpaquePointer) throws -> T) rethrows -> T {
    uses += 1
    defer {
      uses -= 1
      if uses == 0, let work = whenUnused {
        whenUnused = nil
        work()
      }
    }
    return try withExtendedLifetime(self) { try work(pointer) }
  }

  deinit {
    MainActor.assumeIsolated {
      _ = bake_native_doc_drain_release_queue(pointer)
      withExtendedLifetime((host.nativeHost, content)) { bake_native_doc_free(pointer) }
      host.documentWasFreed()
      whenFreed?()
    }
  }
}

/// The JavaScript runtime of a root, under the same rule.
@MainActor
final class BakeRuntime {
  nonisolated(unsafe) private let pointer: OpaquePointer
  private let document: BakeDocument

  init(_ pointer: OpaquePointer, document: BakeDocument) {
    self.pointer = pointer
    self.document = document
  }

  func use<T>(_ work: (OpaquePointer) throws -> T) rethrows -> T {
    try withExtendedLifetime(self) { try document.use { _ in try work(pointer) } }
  }

  /// Nothing enters any more. Code that already runs goes on to its end.
  func close() { bake_jsi_runtime_close(pointer) }

  deinit {
    // The runtime goes before the document: its last garbage collection gives the nodes that JavaScript still held
    // back to the document, so that has to be there. The document's reference goes when the runtime is really gone.
    MainActor.assumeIsolated {
      bake_jsi_runtime_free_then(pointer, { document in
        guard let document else { return }
        Unmanaged<BakeDocument>.fromOpaque(document).release()
      }, Unmanaged.passRetained(document).toOpaque())
    }
  }
}
#endif
