#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// How many rows does iOS bind inside `__bn.commit`, and does each step show its rows in the same frame (#638)?
/// It runs the pages of `examples/bind-count`, built with `bake build --target ios`. Keep the `BINDS` lines.
@MainActor final class BindCountTests: XCTestCase {
  private static let steps = ["mount", "change", "append", "prepend", "jump", "shrink", "grow"]

  func testReact() async throws { try await run("react", bundle: "examples/bind-count/react/dist/ios") }
  func testOctane() async throws { try await run("octane", bundle: "examples/bind-count/dist/ios") }

  private func run(_ renderer: String, bundle: String) async throws {
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let dir = repo.appendingPathComponent(bundle)
    try XCTSkipUnless(FileManager.default.fileExists(atPath: dir.path), "build \(bundle) first")
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    let root = BakeNativeRootView(frame: window.bounds)
    let page = UIViewController()
    page.view.addSubview(root)
    window.rootViewController = page
    window.makeKeyAndVisible()
    defer {
      root.destroy()
      window.isHidden = true
    }
    var logged: [String] = []
    root.onJsLog = { _, message in logged.append(message) }
    root.loadBundle(at: dir, initialSize: window.bounds.size, deferHermes: false)
    for _ in 0..<5 { await drainMainQueue() }

    for dynamic in [false, true] {
      if dynamic {
        root.sendEvent("bindStep", payload: "dynamic")
        for _ in 0..<3 { await drainMainQueue() }
        root.sendEvent("bindStep", payload: "report")
      }
      for step in Self.steps {
        logged = []
        root.sendEvent("bindStep", payload: step)
        // No turn of the run loop passes from here to the checks. UIKit does this layout before it draws the frame.
        window.layoutIfNeeded()
        let list = try XCTUnwrap(find(root), "\(renderer) \(step): no list, log \(logged)")
        list.layoutIfNeeded()
        root.sendEvent("bindStep", payload: "rows")
        let ids = (logged.last { $0.hasPrefix("ROWS ") } ?? "").split(separator: " ").dropFirst().map(String.init)
        let shown = check(root, list, ids: ids, dynamic: dynamic)
        root.sendEvent("bindStep", payload: "report")
        let count = logged.last { $0.hasPrefix("BINDS ") } ?? "BINDS none, log \(logged)"
        let name = "\(renderer) \(dynamic ? "estimated" : "fixed") \(step)"
        print("\(count) \(name) rows=\(shown.rows) wrong=\(shown.wrong)")
        XCTAssertGreaterThan(shown.rows, 0, name)
        XCTAssertEqual(shown.wrong, [], name)
        for _ in 0..<3 { await drainMainQueue() }
      }
    }
  }

  private func find(_ view: UIView) -> BakeCollectionList? {
    if let list = view as? BakeCollectionList { return list }
    for child in view.subviews { if let list = find(child) { return list } }
    return nil
  }

  /// Every visible cell holds the row of the data at its place, in the version of this step, at the height of that row.
  private func check(
    _ root: BakeNativeRootView, _ list: BakeCollectionList, ids: [String], dynamic: Bool
  ) -> (rows: Int, wrong: [String]) {
    var wrong: [String] = []
    let paths = list.indexPathsForVisibleItems.sorted()
    for path in paths {
      guard let cell = list.cellForItem(at: path), ids.indices.contains(path.item) else {
        wrong.append("\(path.item): no cell, or no such row in \(ids.count)")
        continue
      }
      let id = ids[path.item]
      guard let row = root.transitionSource(id: id), row.isDescendant(of: cell) else {
        wrong.append("\(path.item): \(id) is not in its cell")
        continue
      }
      let key = Int(id.split(separator: "-")[1]) ?? -1
      let height: CGFloat = dynamic ? CGFloat(40 + (key % 3) * 25) : 50
      if abs(row.bounds.height - height) > 0.5 || abs(cell.bounds.height - height) > 0.5 {
        wrong.append("\(path.item) \(id): row \(row.bounds.height), cell \(cell.bounds.height), not \(height)")
      }
    }
    return (paths.count, wrong)
  }
}
#endif
