#if canImport(UIKit) && BAKE_DRAWN_LINES
@testable import BakeNativeKit

/// Test aid, never for a PR: the tests of #1313 call the function of that change. Here they get the one of
/// `main`, which knows nothing of the core's lines.
extension BakeLayoutDumpLogic {
  static func addDrawnLines(jsonString: String, fromCore: (UInt) -> Bool, resolve: (UInt) -> Int?) -> String {
    addDrawnLines(jsonString: jsonString, resolve: resolve)
  }
}
#endif
