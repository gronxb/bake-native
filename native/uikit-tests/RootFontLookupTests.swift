#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// `root.font(family:size:weight:italic:)`: how native code of the app gets a font of the bundle (#564).
@MainActor
final class RootFontLookupTests: XCTestCase {
  /// A view of the app that draws with the font of its root.
  private final class Badge: UIView {
    static var made: [Badge] = []
    private(set) var font: UIFont?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      font = BakeNativeRootView.root(of: self)?.font(family: "Shared Face", size: 20)
    }
  }

  func testAFontIsFoundAsTextFindsIt() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    XCTAssertNil(root.font(family: "Shared Face", size: 20), "before a bundle is loaded")
    XCTAssertNotNil(root.font(family: "Helvetica", size: 20), "an installed font needs no bundle")
    load(try bundle(), in: root)

    XCTAssertEqual(root.font(family: "Shared Face", size: 20)?.familyName, "Geist", "the name in CSS")
    XCTAssertEqual(root.font(family: "Geist Mono", size: 20)?.familyName, "Geist Mono", "the name inside a file")
    XCTAssertEqual(root.font(family: "Helvetica", size: 20)?.familyName, "Helvetica", "an installed font")
    XCTAssertEqual(root.font(family: "Shared Face", size: 20)?.pointSize, 20)
    XCTAssertNil(root.font(family: "No Such Font", size: 20), "a font that nobody has is not the system's font")

    let regular = try XCTUnwrap(root.font(family: "Shared Face", size: 40))
    let bold = try XCTUnwrap(root.font(family: "Shared Face", size: 40, weight: .bold))
    XCTAssertNotEqual(
      FontFileFixtures.width("WiWiWi", regular as CTFont), FontFileFixtures.width("WiWiWi", bold as CTFont), accuracy: 0.5,
      "bold has the letters of regular"
    )

    root.destroy()
    XCTAssertNil(root.font(family: "Shared Face", size: 20), "after destroy")
    XCTAssertNil(root.font(family: "Geist Mono", size: 20), "after destroy")
  }

  func testANativeViewOfTheAppReachesItsRoot() throws {
    let name = "RootFontBadge"
    Badge.made = []
    defer { Badge.made = [] }
    BakeNativeCustomViewRegistry.shared.register(name: name) {
      let badge = Badge()
      Badge.made.append(badge)
      return badge
    }
    defer { BakeNativeCustomViewRegistry.shared.unregister(name: name) }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    window.isHidden = false
    defer { window.isHidden = true }
    // Smaller than the window and not at its corner.
    let root = BakeNativeRootView(frame: CGRect(x: 20, y: 80, width: 300, height: 200))
    window.addSubview(root)
    defer { root.destroy() }
    let type = BakeNativeCustomViewRegistry.typeId(for: name)
    load(try bundle(js: """
      const inPage = __bn.createCustom(\(type));
      const modal = __bn.create(9);
      __bn.insert(modal, __bn.createCustom(\(type)), null);
      __bn.insert(__bn.root(), inPage, null);
      __bn.attr(modal, "open", "true");
      __bn.insert(__bn.root(), modal, null);
      __bn.showModal(modal);
      __bn.commit();
    """), in: root)

    XCTAssertEqual(Badge.made.count, 2, "SETUP: one view in the page and one in the modal")
    for (badge, place) in zip(Badge.made, ["page", "modal"]) {
      XCTAssertTrue(BakeNativeRootView.root(of: badge) === root, place)
      let label = UILabel()
      badge.addSubview(label)
      XCTAssertTrue(BakeNativeRootView.root(of: label) === root, "a view inside the \(place)'s view")
    }
    XCTAssertEqual(Badge.made.first?.font?.familyName, "Geist", "the view got no font of the bundle when it was shown")
    XCTAssertNil(BakeNativeRootView.root(of: window))
  }

  private func load(_ bundle: URL, in root: BakeNativeRootView) {
    root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
  }

  /// "Shared Face" is the CSS name of a variable file with the name Geist inside. No rule names the Geist Mono file.
  private func bundle(js: String = "__bn.commit();") throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bn-lookup-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: dir) }
    try FontFileFixtures.core("Geist-Variable").write(to: dir.appendingPathComponent("fonts/face.ttf"))
    try FontFileFixtures.geist("GeistMono-Regular").write(to: dir.appendingPathComponent("fonts/mono.ttf"))
    let manifest = """
      {"fonts":[{"family":"Shared Face","weight":"100 900","style":"normal","css":"","sources":[{"url":"fonts/face.ttf"}]}]}
    """
    try Data(manifest.utf8).write(to: dir.appendingPathComponent("manifest.json"))
    try Data(js.utf8).write(to: dir.appendingPathComponent("app.js"))
    return dir
  }
}
#endif
