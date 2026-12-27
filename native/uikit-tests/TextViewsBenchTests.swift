#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Darwin
import QuartzCore
import UIKit
import XCTest

/// Run only: how long 300 texts take to mount and draw, how many views they have, and how much memory those take. The
/// arms of a row run in turns in one process, and the first one runs twice, so its two numbers say how much is noise.
/// Nothing here judges a time.
///
/// How to read the numbers, written before any of them existed. "Ratio" is the median ratio to the first arm.
/// 1. Noise first: the ratio of the repeated first arm is between 0.99 and 1.01. Outside of that the row has no result,
///    whatever its other arms say. It runs again with 120 rounds, and then with 240. After that a device decides.
/// 2. FAMILY: the ratio of "own-family". FIXED and LOW: the ratio of "clipped" at the base divided by the one at the
///    change, each from its own run, and rule 1 holds for both runs.
/// 3. Up to 1.02 is within the limit of 3 %, and from 1.04 on it is above. Between them a device decides.
/// 4. Memory has a clear step when "own-family" differs from "app-font" by more than five times what "app-font-again"
///    does, and by more than 5 %.
/// 5. All raw times are kept, no round is left out, and a row that has a result does not run again for a better one.
@MainActor
final class TextViewsBenchTests: XCTestCase {
  private let texts = 300
  private let rounds = 60
  private let warmUp = 6

  private struct Arm {
    let name: String
    let css: String
    /// The default font of the app while this arm runs. Without one it is the font of the system.
    var appFont: String?
    /// The second views that the arm must have, or nil where the row asks for their number.
    var secondViews: Int?
    let text: (Int) -> String
  }

  private struct Mount {
    let ms: Double
    let views: Int
    let secondViews: Int
    let kilobytes: Double
  }

  override func tearDown() async throws { BakeFontRegistry.setDefaultFamily(nil) }

  /// The same texts, sheet and letters: only in one arm the family is the default font of the app. The last arm sets no
  /// family, so it has the letters of the initial font and its time is not comparable with the others.
  func testPlainTextsWithAFamilyOfTheirOwn() throws {
    let text = { (index: Int) in "Row \(index) paid on Friday" }
    let own = "font-family: 'Helvetica Neue'; font-size: 16px; line-height: 24px;"
    try run("FAMILY", [
      Arm(name: "app-font", css: own, appFont: "Helvetica Neue", secondViews: 0, text: text),
      Arm(name: "own-family", css: own, secondViews: texts, text: text),
      Arm(name: "app-font-again", css: own, appFont: "Helvetica Neue", secondViews: 0, text: text),
      Arm(name: "no-family", css: "font-size: 16px; line-height: 24px;", text: text),
    ])
  }

  /// Texts of several lines that fit into a box of fixed width and height, in the default font of the app. A build that
  /// looks for lines below the box counts them in the first arm and not in the second, where the box clips. Compare the
  /// first arm by its ratio to the second one, between two builds.
  func testWrappedTextsInFixedBoxes() throws {
    let text = { (index: Int) in "Row \(index) was paid on Friday, 12 December, and the rest follows in January" }
    let box = "font-family: system-ui; font-size: 16px; line-height: 24px; width: 200px; height: 120px;"
    try run("FIXED", [
      Arm(name: "visible", css: box, secondViews: 0, text: text),
      Arm(name: "clipped", css: box + "overflow: hidden;", secondViews: 0, text: text),
      Arm(name: "visible-again", css: box, secondViews: 0, text: text),
    ])
  }

  /// Texts of several lines whose letters are higher than the line, in boxes as high as their lines. They have a second
  /// view in both builds. One that counts the lines of such a text breaks it once more. The clipped arm has no second
  /// view, so only its ratio in one build against the other says something.
  func testWrappedTextsWithLowLines() throws {
    let text = { (index: Int) in "Row \(index) was paid on Friday, 12 December, and the rest follows in January" }
    let box = "font-family: system-ui; font-size: 16px; line-height: 12px; width: 200px;"
    try run("LOW", [
      Arm(name: "visible", css: box, secondViews: texts, text: text),
      Arm(name: "clipped", css: box + "overflow: hidden;", secondViews: 0, text: text),
      Arm(name: "visible-again", css: box, secondViews: texts, text: text),
    ])
  }

  private func run(_ row: String, _ arms: [Arm]) throws {
    var mounts = [[Mount]](repeating: [], count: arms.count)
    for round in 0..<(rounds + warmUp) {
      // Each arm has each place in the round equally often.
      for step in arms.indices {
        let index = (step + round) % arms.count
        let mount = try autoreleasepool { try self.mount(arms[index]) }
        if let wanted = arms[index].secondViews {
          XCTAssertEqual(mount.secondViews, wanted, "SETUP: \(row) \(arms[index].name)")
        }
        if round >= warmUp { mounts[index].append(mount) }
      }
    }
    for (index, arm) in arms.enumerated() {
      let times = mounts[index].map(\.ms)
      let ratios = zip(times, mounts[0].map(\.ms)).map { $0 / $1 }
      let last = try XCTUnwrap(mounts[index].last)
      print(
        "TEXTBENCH \(row) \(arm.name): views \(last.views), second views \(last.secondViews),",
        String(
          format: "median %.3f ms, middle half %.3f to %.3f, ratio to the first arm %.4f (%.4f to %.4f), memory %.0f KB",
          part(times, 0.5), part(times, 0.25), part(times, 0.75),
          part(ratios, 0.5), part(ratios, 0.25), part(ratios, 0.75), part(mounts[index].map(\.kilobytes), 0.5)
        )
      )
      print("TEXTBENCH \(row) \(arm.name) raw ms:", times.map { String(format: "%.3f", $0) }.joined(separator: " "))
    }
  }

  /// The value that `share` of the sorted `values` are below.
  private func part(_ values: [Double], _ share: Double) -> Double {
    let sorted = values.sorted()
    return sorted.isEmpty ? .nan : sorted[Int((Double(sorted.count - 1) * share).rounded())]
  }

  /// One mount in a new root that is smaller than its window: the time from the first node to the last drawn view.
  private func mount(_ arm: Arm) throws -> Mount {
    // This clears the fonts and shaped lines, so no arm starts with those of the one before.
    BakeFontRegistry.setDefaultFamily(arm.appFont)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 100, width: 330, height: 600))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.doc)
    let core = try XCTUnwrap(root.core)
    let sheet = "body { margin: 0 } .row { color: black; flex-shrink: 0; \(arm.css) }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(core, "bench", 5, sheet, sheet.utf8.count), 0)
    func add(_ text: String) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(core, 1))
      bake_native_node_set_attr(node, "class", 5, "row", 3)
      bake_native_node_set_text(node, text, text.utf8.count)
      bake_native_node_insert(bake_native_doc_root(core), node, nil)
      return node
    }
    func show(_ nodes: [OpaquePointer]) throws -> [BakeText] {
      _ = bake_native_doc_commit(core, 330, 600)
      root.host.applyEffects(doc: doc)
      root.layoutIfNeeded()
      let labels = try nodes.map { node in
        try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(node))) as? BakeText)
      }
      for label in labels {
        label.layoutIfNeeded()
        label.layer.displayIfNeeded()
        for view in label.subviews { view.layer.displayIfNeeded() }
      }
      return labels
    }
    // The first text of an arm loads its font. That is not part of the mount.
    _ = try show([try add("Font")])

    let words = (0..<texts).map(arm.text)
    let before = footprint()
    let start = CACurrentMediaTime()
    let labels = try show(try words.map(add))
    let ms = (CACurrentMediaTime() - start) * 1000
    let kilobytes = (footprint() - before) / 1024
    let second = labels.reduce(0) { $0 + $1.subviews.filter { $0 is BakeOverflowTextView }.count }
    return Mount(ms: ms, views: labels.reduce(0) { $0 + 1 + $1.subviews.count }, secondViews: second, kilobytes: kilobytes)
  }

  /// The memory that iOS counts for this process, in bytes.
  private func footprint() -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let result = withUnsafeMutablePointer(to: &info) { pointer in
      pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    return result == KERN_SUCCESS ? Double(info.phys_footprint) : .nan
  }
}
#endif
