#if canImport(UIKit)
import Foundation

/// Resume after work already enqueued on the main queue, including deferred UIKit focus changes.
@MainActor
func drainMainQueue() async {
  await withCheckedContinuation { continuation in
    DispatchQueue.main.async { continuation.resume() }
  }
}
#endif
