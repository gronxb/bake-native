#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// The page of `examples/bind-count` in one renderer, built with `bake build --target ios`.
@MainActor private final class BindPage {
  let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
  private(set) var log: [String] = []
  private let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))

  init(_ renderer: String) async throws {
    let bundle = renderer == "react" ? "examples/bind-count/react/dist/ios" : "examples/bind-count/dist/ios"
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    let dir = repo.appendingPathComponent(bundle)
    try XCTSkipUnless(FileManager.default.fileExists(atPath: dir.path), "build \(bundle) first")
    let page = UIViewController()
    page.view.addSubview(root)
    window.rootViewController = page
    window.makeKeyAndVisible()
    root.onJsLog = { [unowned self] _, message in self.log.append(message) }
    root.loadBundle(at: dir, initialSize: window.bounds.size, deferHermes: false)
    // The effect that listens can run some turns after the first screen.
    for _ in 0..<250 where !log.contains("READY") { try await Task.sleep(nanoseconds: 20_000_000) }
    print("BINDS log before the first step, \(renderer): \(log)")
    XCTAssertTrue(log.contains("READY"), "\(renderer) does not listen: \(log)")
  }

  func close() {
    root.destroy()
    window.isHidden = true
  }

  func send(_ step: String) { root.sendEvent("bindStep", payload: step) }

  /// The lines that `work` logs.
  func lines(_ work: () -> Void) -> [String] {
    let start = log.count
    work()
    return Array(log[start...])
  }

  func find<View: UIView>(_ type: View.Type, in view: UIView? = nil) -> View? {
    let view = view ?? root
    if let found = view as? View { return found }
    for child in view.subviews { if let found = find(type, in: child) { return found } }
    return nil
  }

  /// Calls `read` before the main run loop sleeps, after Core Animation has committed the layers of this turn.
  func endOfTurn<Result: Sendable>(_ read: @escaping @MainActor () -> Result) async -> Result {
    await withCheckedContinuation { continuation in
      let observer = CFRunLoopObserverCreateWithHandler(
        nil, CFRunLoopActivity.beforeWaiting.rawValue, false, CFIndex.max
      ) { _, _ in
        continuation.resume(returning: MainActor.assumeIsolated { read() })
      }
      CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
    }
  }
}

/// How many rows does iOS bind inside `__bn.commit`, and does the first drawn frame after each step show the right
/// rows at the right height (#638)? Keep the lines that start with `BINDS`.
@MainActor final class BindCountTests: XCTestCase {
  private static let steps = ["mount", "change", "append", "prepend", "jump", "shrink", "grow"]
  private struct Frame: Sendable {
    let laidOut: Bool
    let rows: Int
    let wrong: [String]
  }

  func testReact() async throws { try await run("react") }
  func testOctane() async throws { try await run("octane") }
  func testFastScrollReact() async throws { try await scroll("react") }
  func testFastScrollOctane() async throws { try await scroll("octane") }

  /// 12 frames down and 12 back, 200 points each: two thirds of the list are new in every frame. Each visible row
  /// must be there with its final height in every frame, so no frame can differ from the next one.
  private func scroll(_ renderer: String) async throws {
    let page = try await BindPage(renderer)
    defer { page.close() }
    for dynamic in [false, true] {
      if dynamic { await showEstimatedList(page) }
      // `change` commits once after the mount, which gives the first rows of the estimated list their heights.
      for step in ["mount", "change"] {
        page.send(step)
        for _ in 0..<5 { _ = await page.endOfTurn {} }
      }
      let name = "\(renderer) \(dynamic ? "estimated" : "fixed") fast scroll"
      let list = try XCTUnwrap(page.find(BakeCollectionList.self), name)
      let ids = page.lines { page.send("rows") }.last?.split(separator: " ").dropFirst().map(String.init) ?? []
      page.send("report")
      var frames = 0
      var far: CGFloat = 0
      var wrong: [String] = []
      for step in 1...24 {
        let y = CGFloat(step <= 12 ? step : 24 - step) * 200
        list.setContentOffset(CGPoint(x: 0, y: y), animated: false)
        let frame = await page.endOfTurn { [unowned self] in self.read(page, ids: ids, dynamic: dynamic, drawn: true) }
        far = max(far, list.contentOffset.y)
        if frame.rows > 0 { frames += 1 }
        wrong += frame.wrong.map { "frame \(step): \($0)" }
      }
      let count = page.lines { page.send("report") }.last ?? "BINDS none"
      let errors = page.log.filter { $0.hasPrefix("Uncaught") }
      print("\(count) | \(name) | frames=\(frames) of 24 far=\(far) | wrong=\(wrong) | errors=\(errors)")
      XCTAssertEqual(frames, 24, "\(name): frames with rows")
      XCTAssertGreaterThan(far, 2000, "\(name): the list did not move")
      XCTAssertEqual(wrong, [], name)
      XCTAssertEqual(errors, [], name)
      // The way down alone passes more than 30 new rows. Without binds this test would prove nothing.
      XCTAssertGreaterThan(binds("inside", count) + binds("after", count), 20, name)
    }
  }

  private func showEstimatedList(_ page: BindPage) async {
    page.send("dynamic")
    for _ in 0..<3 { await drainMainQueue() }
    page.send("report")
  }

  private func binds(_ place: String, _ line: String) -> Int {
    Int(line.split(separator: " ").first { $0.hasPrefix(place + "=") }?.dropFirst(place.count + 1) ?? "") ?? -1
  }

  private func run(_ renderer: String) async throws {
    let page = try await BindPage(renderer)
    defer { page.close() }
    for dynamic in [false, true] {
      if dynamic { await showEstimatedList(page) }
      for step in Self.steps {
        _ = try await take(page, step, "\(renderer) \(dynamic ? "estimated" : "fixed") \(step)", dynamic: dynamic)
      }
      // The control: the list binds rows while `__bn.commit` still runs. The counter must see them.
      let host = page.root.host
      let onCommit = host.onCommit
      var scrolled = false
      host.onCommit = { [unowned page] stats in
        onCommit?(stats)
        guard !scrolled, let list = page.find(BakeCollectionList.self) else { return }
        scrolled = true
        _ = list.scrollToProgrammatic(CGPoint(x: 0, y: 1000), animated: false)
        list.layoutIfNeeded()
      }
      let name = "\(renderer) \(dynamic ? "estimated" : "fixed") control"
      let inside = try await take(page, "change", name, dynamic: dynamic)
      host.onCommit = onCommit
      XCTAssertTrue(scrolled, name)
      XCTAssertGreaterThan(inside, 0, "\(name): the counter misses a row bound inside a commit")
    }
  }

  /// Sends one step and reads the cells of the frames after it. This test asks for no layout itself, so the first
  /// time that the list has no layout to do is the first frame that UIKit draws. Returns the binds inside commits.
  private func take(_ page: BindPage, _ step: String, _ name: String, dynamic: Bool) async throws -> Int {
    let start = page.log.count
    page.send(step)
    let ids = page.lines { page.send("rows") }.last?.split(separator: " ").dropFirst().map(String.init) ?? []
    var frames: [Frame] = []
    for _ in 0..<60 where frames.count < 4 {
      let frame = await page.endOfTurn { [unowned self] in self.read(page, ids: ids, dynamic: dynamic) }
      if frame.laidOut { frames.append(frame) }
      try await Task.sleep(nanoseconds: 17_000_000)
    }
    let count = page.lines { page.send("report") }.last ?? "BINDS none"
    let errors = page.log[start...].filter { $0.hasPrefix("Uncaught") }
    print("\(count) | \(name) | first frame: \(text(frames.first)) | last: \(text(frames.last)) | errors=\(errors)")
    let first = try XCTUnwrap(frames.first, "\(name): no frame, log \(page.log.suffix(5))")
    XCTAssertGreaterThan(first.rows, 0, name)
    XCTAssertEqual(first.wrong, [], "\(name): first frame")
    XCTAssertEqual(frames.last?.wrong, [], "\(name): last frame")
    XCTAssertEqual(errors, [], name)
    return binds("inside", count)
  }

  private func text(_ frame: Frame?) -> String { frame.map { "rows=\($0.rows) wrong=\($0.wrong)" } ?? "none" }

  /// Every visible cell holds the row of the data at its place, in the version of this step, at the height of that row.
  /// `drawn`: the list has its layout and was drawn in this turn, also when it has asked for the next one.
  private func read(_ page: BindPage, ids: [String], dynamic: Bool, drawn: Bool = false) -> Frame {
    guard let list = page.find(BakeCollectionList.self), let window = list.window,
          drawn || (!list.layer.needsLayout() && !window.layer.needsLayout())
    else { return Frame(laidOut: false, rows: 0, wrong: []) }
    var wrong: [String] = []
    let paths = list.indexPathsForVisibleItems.sorted()
    for path in paths {
      guard let cell = list.cellForItem(at: path), ids.indices.contains(path.item) else {
        wrong.append("\(path.item): no cell, or no such row in \(ids.count)")
        continue
      }
      let id = ids[path.item]
      guard let row = page.root.transitionSource(id: id), row.isDescendant(of: cell) else {
        wrong.append("\(path.item): \(id) is not in its cell")
        continue
      }
      let key = Int(id.split(separator: "-")[1]) ?? -1
      let height: CGFloat = dynamic ? CGFloat(40 + (key % 3) * 25) : 50
      if abs(row.bounds.height - height) > 0.5 || abs(cell.bounds.height - height) > 0.5 {
        wrong.append("\(path.item) \(id): row \(row.bounds.height), cell \(cell.bounds.height), not \(height)")
      }
    }
    return Frame(laidOut: true, rows: paths.count, wrong: wrong)
  }
}

/// What an app hears when the row of the focused field goes away, on the real page (#638). As Chromium with React:
/// a hidden field sends one `onBlur`, after the commit; a removed one sends none. Keep the `FIELD` lines.
@MainActor final class FocusPageTests: XCTestCase {
  func testReact() async throws { try await run("react") }
  func testOctane() async throws { try await run("octane") }

  private func run(_ renderer: String) async throws {
    let page = try await BindPage(renderer)
    defer { page.close() }
    for kind in ["input", "area"] {
      for action in ["hide", "remove"] {
        for when in ["event", "later"] {
          let name = "\(renderer) \(kind) \(action) \(when)"
          page.send("field \(kind) \(action) \(when)")
          await turns()
          let editor: UIView = try XCTUnwrap(
            kind == "area" ? page.find(BakeTextArea.self) : page.find(BakeTextInput.self), "\(name): no field"
          )
          let start = page.log.count
          let took = editor.becomeFirstResponder()
          await turns()
          if when == "later" {
            page.send("leave")
            await turns()
          }
          let lines = Array(page.log[start...])
          print("FIELD \(name) | became first: \(took) | \(lines) | first at the end: \(editor.isFirstResponder)")
          let blur = action == "hide" ? ["FIELD blur saw=hide commit=0"] : []
          XCTAssertEqual(lines, ["FIELD focus saw=shown commit=0"] + blur, name)
          XCTAssertFalse(editor.isFirstResponder, name)
          _ = editor.resignFirstResponder()
          page.send("field")
          await turns()
        }
      }
    }
  }

  private func turns() async { for _ in 0..<5 { await drainMainQueue() } }
}
#endif
