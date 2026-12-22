@testable import BakeNativeKit
import Foundation
import XCTest

/// One set of fonts per bundle, for all roots that show it, and only as long as a root shows it (#564).
@MainActor
final class BakeBundleFontsTests: XCTestCase {
  private lazy var table = BakeBundleFontsTable()

  func testRootsOfOneBundleShareItsFonts() throws {
    let bundle = try makeBundle()
    let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table), other = BakeRootFonts(table: table)
    let fonts = one.open(bundle)
    XCTAssertTrue(two.open(bundle.appendingPathComponent("../\(bundle.lastPathComponent)")) === fonts, "another spelling")
    XCTAssertFalse(other.open(try makeBundle()) === fonts, "an equal bundle at another place")
    XCTAssertEqual(fonts.rules.map(\.family), ["Brand"])
    XCTAssertEqual(fonts.rules.first?.fileURL?.lastPathComponent, "a.ttf")
  }

  /// A bundle that was updated at the same path. A root that is still open keeps what it loaded.
  func testAnotherManifestAtTheSamePathGivesNewFonts() throws {
    let bundle = try makeBundle()
    let before = BakeRootFonts(table: table), after = BakeRootFonts(table: table)
    let old = before.open(bundle)
    try write(manifest(family: "Renamed"), to: bundle, "manifest.json")
    XCTAssertEqual(after.open(bundle).rules.map(\.family), ["Renamed"])
    XCTAssertTrue(before.bundle === old)
    XCTAssertEqual(old.rules.map(\.family), ["Brand"])
  }

  /// A manifest without file hashes does not change with the font. The files are looked at themselves.
  func testAFontReplacedUnderTheSameManifestGivesNewFonts() throws {
    let bundle = try makeBundle()
    let font = bundle.appendingPathComponent("fonts/a.ttf")
    let root = BakeRootFonts(table: table)
    var last = root.open(bundle)
    func assertNew(_ change: String, _ apply: () throws -> Void) rethrows {
      try apply()
      let next = root.open(bundle)
      XCTAssertFalse(next === last, change)
      XCTAssertTrue(root.open(bundle) === next, "\(change): opened again without a change")
      last = next
    }
    try assertNew("another size") { try Data("longer font".utf8).write(to: font) }
    try assertNew("the same size, another date") {
      try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1_000)], ofItemAtPath: font.path)
    }
    try assertNew("the same size and date, another file") {
      let copy = bundle.appendingPathComponent("copy.ttf")
      try Data("LONGER FONT".utf8).write(to: copy)
      try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1_000)], ofItemAtPath: copy.path)
      _ = try FileManager.default.replaceItemAt(font, withItemAt: copy, options: .usingNewMetadataOnly)
    }
  }

  func testAFontThatArrivesLaterIsFound() throws {
    let bundle = try makeBundle(sources: ["fonts/late.ttf", "./fonts/a.ttf"])
    let root = BakeRootFonts(table: table)
    XCTAssertEqual(root.open(bundle).rules.map(\.fileURL?.lastPathComponent), ["a.ttf"])
    try write("font", to: bundle, "fonts/late.ttf")
    XCTAssertEqual(root.open(bundle).rules.map(\.fileURL?.lastPathComponent), ["late.ttf"])
  }

  /// No rule names the file, but text can use it by the name inside it.
  func testAFileInTheFontsFolderWithoutARuleCounts() throws {
    let bundle = try makeBundle()
    let root = BakeRootFonts(table: table)
    let before = root.open(bundle)
    try write("one", to: bundle, "fonts/b.ttf")
    let added = root.open(bundle)
    XCTAssertFalse(added === before, "added")
    try write("other", to: bundle, "fonts/b.ttf")
    let changed = root.open(bundle)
    XCTAssertFalse(changed === added, "changed")
    XCTAssertTrue(root.open(bundle) === changed)
    try FileManager.default.removeItem(at: bundle.appendingPathComponent("fonts/b.ttf"))
    XCTAssertFalse(root.open(bundle) === changed, "removed")
  }

  /// The files cannot show that nothing changed, so no root gets the set of another one.
  func testAFontThatCannotBeReadNeverGivesASharedSet() throws {
    func assertNotShared(_ bundle: URL, _ reason: String) {
      let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table)
      let fonts = one.open(bundle)
      XCTAssertFalse(two.open(bundle) === fonts, reason)
      XCTAssertFalse(one.open(bundle) === fonts, "\(reason): the same root again")
    }
    assertNotShared(try makeBundle(sources: ["fonts/none.ttf"]), "missing")
    assertNotShared(try makeBundle(sources: ["fonts/none.ttf", "fonts/a.ttf"]), "one of two missing")

    let bundle = try makeBundle()
    let font = bundle.appendingPathComponent("fonts/a.ttf")
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: font.path)
    XCTAssertNotEqual(access(font.path, R_OK), 0, "setup: the file is readable")
    assertNotShared(bundle, "no permission")
    try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: font.path)
    let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table)
    XCTAssertTrue(one.open(bundle) === two.open(bundle), "readable again")
  }

  /// The file was fine when the bundle was opened, and was gone when a text needed it.
  func testAFontThatFailedToLoadIsNotSharedAfterwards() throws {
    let bundle = try makeBundle()
    let font = bundle.appendingPathComponent("fonts/a.ttf"), away = bundle.appendingPathComponent("away.ttf")
    let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table)
    let fonts = one.open(bundle)
    try FileManager.default.moveItem(at: font, to: away)
    let rule = try XCTUnwrap(fonts.rules.first)
    XCTAssertNil(fonts.makeCTFont(for: rule, size: 16, weight: 400, italic: false, synthesis: 0))
    // The same file comes back, with the same inode, size and date.
    try FileManager.default.moveItem(at: away, to: font)
    XCTAssertFalse(two.open(bundle) === fonts)
  }

  func testABundleWithoutUsableFontsHasNoRules() throws {
    for text in [nil, "", "{", "{}", manifest(sources: ["fonts/none.ttf"]), manifest(family: " ")] {
      let bundle = try makeBundle()
      if let text {
        try write(text, to: bundle, "manifest.json")
      } else {
        try FileManager.default.removeItem(at: bundle.appendingPathComponent("manifest.json"))
      }
      XCTAssertEqual(BakeRootFonts(table: table).open(bundle).rules, [], text ?? "no manifest")
    }
  }

  func testTheLastRootFreesTheFonts() throws {
    let bundle = try makeBundle(), another = try makeBundle()
    let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table)
    weak var fonts: BakeBundleFonts?
    autoreleasepool {
      fonts = one.open(bundle)
      _ = two.open(bundle)
      one.close()
    }
    XCTAssertNotNil(fonts, "root 2 still shows the bundle")
    XCTAssertEqual(table.liveCount, 1)
    autoreleasepool { _ = two.open(another) }
    XCTAssertNil(fonts, "root 2 loaded another bundle")
    XCTAssertEqual(table.liveCount, 1)
    two.close()
    XCTAssertEqual(table.liveCount, 0)
  }

  /// Sets that are not shared: each one goes with its own root, and the table keeps none of them.
  func testASetThatIsNotSharedIsFreedWithItsRoot() throws {
    let bundle = try makeBundle(sources: ["fonts/none.ttf", "fonts/a.ttf"])
    let one = BakeRootFonts(table: table), two = BakeRootFonts(table: table)
    weak var first: BakeBundleFonts?
    weak var second: BakeBundleFonts?
    autoreleasepool {
      first = one.open(bundle)
      second = two.open(bundle)
    }
    XCTAssertNotNil(first)
    XCTAssertNotNil(second)
    XCTAssertFalse(first === second)
    autoreleasepool { one.close() }
    XCTAssertNil(first, "root 1 is closed")
    XCTAssertNotNil(second, "root 2 still shows the bundle")
    autoreleasepool { two.close() }
    XCTAssertNil(second, "root 2 is closed")
    XCTAssertEqual(table.liveCount, 0)
  }

  // MARK: - Bundles

  private func manifest(family: String = "Brand", sources: [String] = ["fonts/a.ttf"]) -> String {
    let list = sources.map { #"{"url":"\#($0)"}"# }.joined(separator: ",")
    return #"{"fonts":[{"family":"\#(family)","weight":"400","style":"normal","css":"","sources":[\#(list)]}]}"#
  }

  private func makeBundle(sources: [String] = ["fonts/a.ttf"]) throws -> URL {
    let bundle = FileManager.default.temporaryDirectory.appendingPathComponent("bn-fonts-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: bundle.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: bundle) }
    try write(manifest(sources: sources), to: bundle, "manifest.json")
    try write("font", to: bundle, "fonts/a.ttf")
    return bundle
  }

  private func write(_ text: String, to bundle: URL, _ path: String) throws {
    try Data(text.utf8).write(to: bundle.appendingPathComponent(path))
  }
}

#if canImport(UIKit)
import UIKit

@MainActor
final class RootBundleFontsTests: XCTestCase {
  /// It is the last bundle that was loaded: nothing else holds its fonts, not even a text that someone kept.
  func testARootHoldsTheFontsOfItsBundleUntilItIsDestroyed() throws {
    let bundle = FileManager.default.temporaryDirectory.appendingPathComponent("bn-fonts-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    addTeardownBlock { try FileManager.default.removeItem(at: bundle) }
    let js = #"const t = __bn.create(1); __bn.text(t, "Text"); __bn.insert(__bn.root(), t, null); __bn.commit();"#
    try Data(js.utf8).write(to: bundle.appendingPathComponent("app.js"))
    try Data("{}".utf8).write(to: bundle.appendingPathComponent("manifest.json"))
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    weak var fonts: BakeBundleFonts?
    var kept: BakeText?
    autoreleasepool {
      root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
      fonts = root.host.fonts.bundle
      kept = firstText(in: root)
    }
    XCTAssertNotNil(fonts, "the root is open")
    try autoreleasepool {
      XCTAssertTrue(try XCTUnwrap(kept).fonts.current === fonts, "the text uses the fonts of its root")
    }
    autoreleasepool { root.destroy() }
    XCTAssertNil(fonts, "the root is destroyed")
    XCTAssertTrue(try XCTUnwrap(kept).fonts.current === BakeBundleFonts.withoutBundle)
  }

  private func firstText(in view: UIView) -> BakeText? {
    for sub in view.subviews {
      if let text = sub as? BakeText ?? firstText(in: sub) { return text }
    }
    return nil
  }
}
#endif
