@testable import BakeNativeKit
import CoreText
import Foundation
import XCTest

/// A bundle's font files are found by the names inside them, without CoreText knowing the files (#564).
@MainActor
final class BakeBundleFontFilesTests: XCTestCase {
  private lazy var folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-files-\(UUID().uuidString)")

  override func setUp() async throws {
    try FileManager.default.createDirectory(at: folder.appendingPathComponent("fonts"), withIntermediateDirectories: true)
  }

  override func tearDown() async throws {
    try FileManager.default.removeItem(at: folder)
  }

  func testAFaceIsFoundByItsNamesAndNearestWeight() throws {
    for name in ["Geist-Bold", "Geist-Medium", "Geist-Regular", "GeistMono-Regular"] {
      try add(try FontFileFixtures.geist(name), "\(name).ttf")
    }
    try Data("no font".utf8).write(to: folder.appendingPathComponent("fonts/broken.otf"))
    try Data("text".utf8).write(to: folder.appendingPathComponent("fonts/LICENSE.txt"))
    let files = BakeBundleFontFiles(BakeBundleFontFiles.list(in: folder))
    func file(_ face: BakeBundleFontFiles.Face?) -> String? { face?.rule.fileURL?.deletingPathExtension().lastPathComponent }

    XCTAssertEqual(files.families.map { file($0) }, ["Geist-Regular", "GeistMono-Regular"], "the regular file of each family")
    XCTAssertEqual(file(files.face(family: "geist")), "Geist-Regular")
    XCTAssertEqual(file(files.face(family: "Geist", weight: 700)), "Geist-Bold")
    XCTAssertEqual(file(files.face(family: "Geist", weight: 500)), "Geist-Medium")
    XCTAssertEqual(file(files.face(family: "Geist", weight: 700, italic: true)), "Geist-Bold", "there is no italic file")
    XCTAssertEqual(file(files.face(named: "Geist")), "Geist-Regular")
    XCTAssertEqual(file(files.face(named: "Geist-Bold")), "Geist-Bold", "the PostScript name")
    XCTAssertEqual(file(files.face(named: "Geist Bold")), "Geist-Bold", "the full name")
    XCTAssertEqual(file(files.face(named: "Geist-Bold", italic: true)), "Geist-Bold")
    XCTAssertNil(files.face(family: "Geist-Bold"), "CSS names a family")
    XCTAssertNil(files.face(named: "Brand"))
    XCTAssertFalse(files.hasUnreadFile, "a broken file was read")
  }

  func testFilesWithEqualNamesKeepTheirOwnLetters() throws {
    let mono = try FontFileFixtures.geist("GeistMono-Regular")
    try add(mono, "a.ttf")
    let other = folder.appendingPathComponent("other")
    try FileManager.default.createDirectory(at: other.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    try FontFileFixtures.doubledWidths(mono).write(to: other.appendingPathComponent("fonts/a.ttf"))
    let widths = try [folder, other, folder].map { directory in
      let files = BakeBundleFontFiles(BakeBundleFontFiles.list(in: directory))
      let fonts = BakeBundleFonts(rules: [], files: files)
      let font = try XCTUnwrap(fonts.bundleFont(named: "Geist Mono", size: 20, weight: 400, italic: false))
      XCTAssertEqual(CTFontCopyPostScriptName(font) as String, "GeistMono-Regular")
      return FontFileFixtures.width("WiWi", font)
    }
    XCTAssertGreaterThan(widths[0], 1)
    XCTAssertEqual(widths[1], widths[0] * 2, accuracy: 0.5)
    XCTAssertEqual(widths[2], widths[0], accuracy: 0.01)
  }

  /// One variable file is every weight of its family. The italic is a file of its own.
  func testAVariableFileHasEveryWeight() throws {
    try add(try FontFileFixtures.core("Geist-Variable"), "a.ttf")
    try add(try FontFileFixtures.core("Geist-Italic-Variable"), "b.ttf")
    let files = BakeBundleFontFiles(BakeBundleFontFiles.list(in: folder))
    let face = try XCTUnwrap(files.face(family: "Geist", weight: 700))
    XCTAssertEqual(face.rule.fileURL?.lastPathComponent, "a.ttf")
    XCTAssertTrue(face.rule.isVariable)
    XCTAssertEqual([face.rule.weightMin, face.rule.weightMax], [100, 900])
    XCTAssertEqual(files.face(family: "Geist", weight: 700, italic: true)?.rule.fileURL?.lastPathComponent, "b.ttf")

    let fonts = BakeBundleFonts(rules: [], files: files)
    let widths = try [400, 700].map { weight in
      let font = try XCTUnwrap(fonts.bundleFont(named: "Geist", size: 40, weight: weight, italic: false))
      return FontFileFixtures.width("WiWiWi", font)
    }
    XCTAssertNotEqual(widths[0], widths[1], accuracy: 0.5, "bold has the letters of regular")
  }

  func testAFileThatIsGoneWhenItsNameIsReadIsUnread() throws {
    try add(try FontFileFixtures.geist("Geist-Regular"), "a.ttf")
    let files = BakeBundleFontFiles(BakeBundleFontFiles.list(in: folder))
    try FileManager.default.removeItem(at: folder.appendingPathComponent("fonts/a.ttf"))
    XCTAssertNil(files.face(family: "Geist"))
    XCTAssertTrue(files.hasUnreadFile)
  }

  func testABundleWithoutAFontsFolderHasNoFiles() throws {
    XCTAssertEqual(BakeBundleFontFiles.list(in: folder.appendingPathComponent("none")), [])
    XCTAssertTrue(BakeBundleFontFiles().families.isEmpty)
  }

  private func add(_ font: Data, _ name: String) throws {
    try font.write(to: folder.appendingPathComponent("fonts/\(name)"))
  }
}
