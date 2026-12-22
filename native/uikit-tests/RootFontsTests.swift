#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// Each root draws with the fonts of its own bundle, also when another bundle gives a different file
/// the same family name (#564).
@MainActor
final class RootFontsTests: XCTestCase {
  private static let repository = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let sans = repository.appendingPathComponent("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")
  private static let mono = repository.appendingPathComponent("examples/codex-relay/assets/fonts/GeistMono-Regular.ttf")

  /// What a user sees of the text: the box the core gave it, and its pixels.
  private struct Look: Equatable {
    let size: CGSize
    let pixels: Data
  }

  override func tearDown() async throws {
    BakeResourceLoader.registerBundleFonts(in: nil)
  }

  func testATextChangeAfterAnotherRootLoadedUsesTheRootsOwnFont() throws {
    let first = try bundle(font: Self.sans)
    let second = try bundle(font: Self.mono)
    let sansAlone = try changedAlone(first)
    let monoAlone = try changedAlone(second)
    XCTAssertNotEqual(sansAlone.size, monoAlone.size, "The two files must measure differently")
    XCTAssertNotEqual(sansAlone.pixels, monoAlone.pixels, "The two files must draw differently")

    let one = load(first)
    defer { one.destroy() }
    let two = load(second)
    defer { two.destroy() }
    one.sendEvent("change")
    let changed = try look(one)

    XCTAssertEqual(changed.size, sansAlone.size, "Root 1 measures with another font. Root 2's font gives \(monoAlone.size)")
    XCTAssertTrue(
      changed.pixels == sansAlone.pixels,
      "Root 1 draws with another font. The same pixels as with root 2's font: \(changed.pixels == monoAlone.pixels)"
    )
  }

  /// The changed text of a bundle whose root is the only one.
  private func changedAlone(_ bundle: URL) throws -> Look {
    let root = load(bundle)
    defer { root.destroy() }
    root.sendEvent("change")
    return try look(root)
  }

  private func load(_ bundle: URL) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
    return root
  }

  private func look(_ root: BakeNativeRootView) throws -> Look {
    let label = try XCTUnwrap(texts(in: root).first, "The bundle showed no text")
    XCTAssertEqual(label.rawText, "WiWiWi", "The text did not change")
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let renderer = UIGraphicsImageRenderer(size: label.bounds.size, format: format)
    let pixels = renderer.pngData { _ in label.drawText(in: label.bounds) }
    XCTAssertNotEqual(pixels, renderer.pngData { _ in }, "The text drew nothing")
    return Look(size: label.bounds.size, pixels: pixels)
  }

  private func texts(in view: UIView) -> [BakeText] {
    view.subviews.flatMap { sub in (sub as? BakeText).map { [$0] } ?? texts(in: sub) }
  }

  /// A bundle directory as `bake build` writes it, without a baked frame.
  private func bundle(font: URL) throws -> URL {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent("bn-root-fonts-\(UUID().uuidString)")
    let fonts = dir.appendingPathComponent("fonts")
    try files.createDirectory(at: fonts, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    try files.copyItem(at: font, to: fonts.appendingPathComponent("face.ttf"))
    let manifest = """
      {"fonts":[{"family":"Shared Face","weight":"400","style":"normal","css":"","sources":[{"url":"fonts/face.ttf"}]}]}
    """
    // The page is a block, where a text is as wide as the page. In the row its width is the width of its letters.
    let css = """
      .row { display: flex; flex-direction: row; align-items: flex-start; }
      .text { font-family: "Shared Face"; font-size: 40px; }
    """
    let js = """
      const text = __bn.create(1);
      __bn.className(text, "text");
      __bn.text(text, "before");
      const row = __bn.create(0);
      __bn.className(row, "row");
      __bn.insert(row, text, null);
      __bn.insert(__bn.root(), row, null);
      globalThis.__bnHostListeners["change"] = [() => {
        __bn.text(text, "WiWiWi");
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
