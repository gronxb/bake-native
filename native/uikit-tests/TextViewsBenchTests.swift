#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Darwin
import QuartzCore
import UIKit
import XCTest

/// Run only: how long 300 texts take to mount and draw, how many views they have, and how much memory those take. The
/// arms of a row run in turns in one process. Nothing here judges a time: `text-views-bench.mjs` holds the rule for
/// reading the numbers, written before any of them existed, and applies it.
@MainActor
final class TextViewsBenchTests: XCTestCase {
  private let texts = 300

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

  /// The same texts, sheet and letters: only in one arm the family is the default font of the app. Texts without a
  /// family have the letters of the initial font, so only their views are counted. More rounds come from the environment.
  func testPlainTextsWithAFamilyOfTheirOwn() throws {
    let text = { (index: Int) in "Row \(index) paid on Friday" }
    let own = "font-family: 'Helvetica Neue'; font-size: 16px; line-height: 24px;"
    let rounds = Int(ProcessInfo.processInfo.environment["TEXTBENCH_ROUNDS"] ?? "") ?? 60
    try run("FAMILY", rounds: rounds, [
      Arm(name: "app-font", css: own, appFont: "Helvetica Neue", secondViews: 0, text: text),
      Arm(name: "own-family", css: own, secondViews: texts, text: text),
      Arm(name: "app-font-again", css: own, appFont: "Helvetica Neue", secondViews: 0, text: text),
    ])
    let none = try mount(Arm(name: "no-family", css: "font-size: 16px; line-height: 24px;", text: text))
    print("TEXTBENCH FAMILY no-family: views \(none.views), second views \(none.secondViews)")
  }

  /// Texts of several lines that fit into a box of fixed width and height, in the default font of the app. A build that
  /// looks for lines below the box counts them in the first arm and not in the second, where the box clips. Each
  /// arm is compared between two builds.
  func testWrappedTextsInFixedBoxes() throws {
    let text = { (index: Int) in "Row \(index) was paid on Friday, 12 December, and the rest follows in January" }
    let box = "font-family: system-ui; font-size: 16px; line-height: 24px; width: 200px; height: 120px;"
    try run("FIXED", rounds: 20, [
      Arm(name: "visible", css: box, secondViews: 0, text: text),
      Arm(name: "clipped", css: box + "overflow: hidden;", secondViews: 0, text: text),
    ])
  }

  /// Texts of several lines whose letters are higher than the line, in boxes as high as their lines. They have a second
  /// view in both builds. One that counts the lines of such a text breaks it once more.
  func testWrappedTextsWithLowLines() throws {
    let text = { (index: Int) in "Row \(index) was paid on Friday, 12 December, and the rest follows in January" }
    let box = "font-family: system-ui; font-size: 16px; line-height: 12px; width: 200px;"
    try run("LOW", rounds: 20, [
      Arm(name: "visible", css: box, secondViews: texts, text: text),
      Arm(name: "clipped", css: box + "overflow: hidden;", secondViews: 0, text: text),
    ])
  }

  private func run(_ row: String, rounds: Int, _ arms: [Arm]) throws {
    let warmUp = 6
    print("TEXTBENCH \(row) rounds \(rounds)")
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
    for (arm, mounts) in zip(arms, mounts) {
      let last = try XCTUnwrap(mounts.last)
      print("TEXTBENCH \(row) \(arm.name): views \(last.views), second views \(last.secondViews)")
      print("TEXTBENCH \(row) \(arm.name) raw ms:", mounts.map { String(format: "%.3f", $0.ms) }.joined(separator: " "))
      print("TEXTBENCH \(row) \(arm.name) raw KB:", mounts.map { String(format: "%.0f", $0.kilobytes) }.joined(separator: " "))
    }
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
