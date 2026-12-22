#if canImport(UIKit)
import BakeNativeKit
import Darwin
import UIKit
import XCTest

/// Throwaway bench of #564, not for main. It uses public API only, so the same file builds on both sides.
/// Prints one `BENCH <metric> <value>` line per metric. `benchmarks/ios-fonts/pairs.mjs` compares two builds.
@MainActor
final class RootFontBench: XCTestCase {
  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let texts = 200

  func testBench() throws {
    let bundle = try makeBundle()
    var starts: [Double] = []
    for _ in 0..<31 {
      autoreleasepool {
        var root: BakeNativeRootView?
        starts.append(milliseconds {
          root = load(bundle)
          draw(root!)
        })
        root?.destroy()
      }
    }
    report("start_first_ms", starts[0])
    report("start_ms", median(starts.dropFirst()))

    let root = load(bundle)
    defer { root.destroy() }
    draw(root)
    XCTAssertEqual(textCount(root), Self.texts, "setup: the page did not show its texts")

    // Every round has new texts, so each one is shaped and measured.
    var commits: [Double] = [], draws: [Double] = []
    for round in 0..<120 {
      autoreleasepool {
        let commit = milliseconds {
          root.sendEvent("new")
          root.layoutIfNeeded()
        }
        let drawing = milliseconds { draw(root) }
        if round >= 20 {
          commits.append(commit)
          draws.append(drawing)
        }
      }
    }
    report("text_commit_ms", median(commits[...]))
    report("text_draw_ms", median(draws[...]))

    // The same two texts in turn: a warm commit must not keep memory.
    func toggle(_ count: Int) {
      for _ in 0..<count { autoreleasepool { root.sendEvent("toggle") } }
    }
    toggle(500)
    let before = heapBytes()
    toggle(2_000)
    report("kept_bytes_per_commit", Double(heapBytes() - before) / 2_000)
  }

  // MARK: - Measuring

  private func milliseconds(_ body: () -> Void) -> Double {
    let start = DispatchTime.now().uptimeNanoseconds
    body()
    return Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6
  }

  private func median(_ values: ArraySlice<Double>) -> Double {
    values.sorted()[values.count / 2]
  }

  private func heapBytes() -> Int {
    var stats = malloc_statistics_t()
    malloc_zone_statistics(nil, &stats)
    return Int(stats.size_in_use)
  }

  private func report(_ metric: String, _ value: Double) {
    print("BENCH \(metric) \(value)")
  }

  // MARK: - The page

  private func load(_ bundle: URL) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    return root
  }

  private lazy var renderer = UIGraphicsImageRenderer(size: CGSize(width: 390, height: 844))

  private func draw(_ root: BakeNativeRootView) {
    func markDirty(_ view: UIView) {
      view.setNeedsDisplay()
      view.subviews.forEach(markDirty)
    }
    markDirty(root)
    _ = renderer.image { root.layer.render(in: $0.cgContext) }
  }

  private func textCount(_ view: UIView) -> Int {
    view.subviews.reduce(0) { $0 + (String(describing: type(of: $1)) == "BakeText" ? 1 : textCount($1)) }
  }

  private func makeBundle() throws -> URL {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent("bn-font-bench-\(UUID().uuidString)")
    try files.createDirectory(at: dir.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    for (name, path) in [
      ("sans.ttf", "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"),
      ("mono.ttf", "examples/codex-relay/assets/fonts/GeistMono-Regular.ttf"),
    ] {
      try files.copyItem(at: Self.repository.appendingPathComponent(path), to: dir.appendingPathComponent("fonts/\(name)"))
    }
    let manifest = """
      {"fonts":[
        {"family":"Bench Sans","weight":"400","style":"normal","css":"","sources":[{"url":"fonts/sans.ttf"}]},
        {"family":"Bench Mono","weight":"400","style":"normal","css":"","sources":[{"url":"fonts/mono.ttf"}]}
      ]}
    """
    // A third each: the bundle's first font, its second one, and the default font.
    let css = """
      .t0 { font-family: "Bench Sans"; font-size: 14px; }
      .t1 { font-family: "Bench Mono"; font-size: 14px; }
      .t2 { font-size: 14px; }
    """
    let js = """
      const nodes = [];
      for (let i = 0; i < \(Self.texts); i++) {
        const node = __bn.create(1);
        __bn.className(node, "t" + (i % 3));
        __bn.text(node, "Row " + i + " before");
        __bn.insert(__bn.root(), node, null);
        nodes.push(node);
      }
      let round = 0, on = false;
      globalThis.__bnHostListeners["new"] = [() => {
        round++;
        for (let i = 0; i < nodes.length; i++) {
          __bn.text(nodes[i], "Row " + i + " of round " + round + ", long enough to wrap once on a phone screen");
        }
        __bn.commit();
      }];
      globalThis.__bnHostListeners["toggle"] = [() => {
        on = !on;
        for (let i = 0; i < 3; i++) __bn.text(nodes[i], on ? "on and wide" : "off");
        __bn.commit();
      }];
      __bn.commit();
    """
    for (name, content) in [("manifest.json", manifest), ("app.css", css), ("app.js", js)] {
      try content.write(to: dir.appendingPathComponent(name), atomically: true, encoding: .utf8)
    }
    return dir
  }
}
#endif
