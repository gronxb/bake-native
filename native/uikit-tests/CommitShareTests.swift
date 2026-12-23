#if canImport(UIKit)
import BakeNativeKit
import UIKit
import XCTest

/// One process of `benchmarks/commit-638`: runs the bundle that `COMMIT_638` names and prints its result.
@MainActor final class CommitShareTests: XCTestCase {
  func testLogsTheTimeOfACommit() async throws {
    guard let path = ProcessInfo.processInfo.environment["COMMIT_638"], !path.isEmpty else {
      throw XCTSkip("benchmarks/commit-638/run.mjs runs it")
    }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    let page = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    page.view.addSubview(root)
    window.rootViewController = page
    window.makeKeyAndVisible()
    var result: String?
    root.onJsLog = { _, message in
      print(message)
      if message.contains("BENCH638") { result = message }
    }
    let bundle = try Data(contentsOf: URL(fileURLWithPath: path))
    root.loadBundle(baked: nil, bundle: bundle, initialSize: window.bounds.size, deferHermes: false)
    for _ in 0..<600 where result == nil { try await Task.sleep(nanoseconds: 100_000_000) }
    root.destroy()
    window.isHidden = true
    XCTAssertTrue(result?.hasPrefix("BENCH638 {") == true, "no result: \(result ?? "none")")
  }
}
#endif
