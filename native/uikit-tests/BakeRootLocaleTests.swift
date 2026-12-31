@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest

@MainActor
final class BakeRootLocaleTests: XCTestCase {
  private func resolve(_ languages: BakeLanguages, locales: String, app: String = UUID().uuidString) -> (BakeResolvedManifestScreen, BakeRootLocale) {
    let manifest = #"{"app":"\#(app)","locales":\#(locales),"defaultScreen":"home","screens":{"home":{"file":"home.baked"}}}"#
    var chosen = bake_app_locale()
    let screen = BakeManifestBridge.resolveScreenFromManifest(
      manifestData: Data(manifest.utf8), explicitScreen: nil, savedGroup: nil, explicitParamsJson: nil,
      languages: languages, locale: &chosen
    )
    return (screen, BakeRootLocale(open: chosen))
  }

  private func tag(_ locale: BakeRootLocale) -> String {
    withUnsafeBytes(of: locale.open!.tag) { String(cString: $0.bindMemory(to: CChar.self).baseAddress!) }
  }

  func testTheLanguagesReachTheCore() {
    let (ko, koLocale) = resolve(BakeLanguages(system: ["ko-KR", "en-US"]), locales: #"["ko","en"]"#)
    XCTAssertEqual(tag(koLocale), "ko")
    XCTAssertEqual(ko.frameRelPath, "home.baked")
    // Another language than the first has no baked screen, and no error.
    let (en, enLocale) = resolve(BakeLanguages(system: ["en-US"]), locales: #"["ko","en"]"#)
    XCTAssertEqual(tag(enLocale), "en")
    XCTAssertTrue(en.ok)
    XCTAssertNil(en.frameRelPath)
    let given = BakeLanguages(host: "en", saved: "ko", system: ["ko"])
    XCTAssertEqual(tag(resolve(given, locales: #"["ko","en"]"#).1), "en")
    XCTAssertEqual(tag(resolve(BakeLanguages(saved: "en", system: ["ko"]), locales: #"["ko","en"]"#).1), "en")
  }

  func testTheDirectionIsTheOneOfTheLanguage() {
    let arabic = BakeLanguages(system: ["ar-EG"])
    XCTAssertTrue(resolve(arabic, locales: #"["en","ar"]"#).1.isRightToLeft)
    XCTAssertFalse(resolve(arabic, locales: #"["en"]"#).1.isRightToLeft)
    XCTAssertFalse(BakeRootLocale().isRightToLeft)
  }

  func testTheSavedKeyIsTheAppsOwn() {
    func key(_ json: String) -> String? { BakeManifestBridge.savedLocaleKey(manifestData: Data(json.utf8)) }
    XCTAssertEqual(key(#"{"app":"shop","locales":["ko","en"]}"#), "BakeNativeAppLocale.shop")
    XCTAssertNil(key(#"{"app":"shop","locales":["ko"]}"#))
    XCTAssertNil(key(#"{"locales":["ko","en"]}"#))
    XCTAssertNil(BakeManifestBridge.savedLocaleKey(manifestData: nil))
  }

  func testASavedChoiceIsReadOncePerProcessAndApp() {
    let shop = UUID().uuidString, bank = UUID().uuidString
    var store = [shop: "ko"]
    func language(_ app: String, system: String) -> String {
      let languages = BakeLanguages(saved: store[app], system: [system])
      return tag(resolve(languages, locales: #"["ko","en"]"#, app: app).1)
    }
    XCTAssertEqual(language(shop, system: "en"), "ko")
    XCTAssertEqual(language(bank, system: "ko"), "ko")
    store = [shop: "en", bank: "en"]
    XCTAssertEqual(language(shop, system: "en"), "ko")
    XCTAssertEqual(language(bank, system: "ko"), "ko")
    // No saved choice: the system still decides for each new root.
    XCTAssertEqual(language(bank, system: "en"), "en")
  }

  #if canImport(UIKit)
  /// A row with one 40 pt child, laid out by the language, and what `locale()` and `dir()` read.
  private static let row = """
    var app = globalThis.__bakeAppLocale;
    console.log([app.tag, app.dir, app.host].join());
    var row = __bn.create(0), child = __bn.create(0);
    __bn.className(row, "row");
    __bn.className(child, "child");
    __bn.attr(child, "data-testid", "child");
    __bn.insert(row, child, null);
    __bn.insert(__bn.root(), row, null);
    __bn.commit();
  """

  private func open(_ root: BakeNativeRootView, locales: String, language: String) throws -> [String] {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("bn-locale-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let css = "body { margin: 0 } .row { flex-direction: row; width: 200px; height: 50px } .child { width: 40px; height: 50px; background-color: #2563eb }"
    try css.write(to: directory.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try Self.row.write(to: directory.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    try #"{"app":"\#(UUID().uuidString)","locales":\#(locales)}"#
      .write(to: directory.appendingPathComponent("manifest.json"), atomically: true, encoding: .utf8)
    var said: [String] = []
    root.onJsLog = { _, message in said.append(message) }
    root.language = language
    root.loadBundle(at: directory, initialSize: root.bounds.size, deferHermes: false)
    return said
  }

  /// Two cards in one window, neither at its corner: each has the direction of its own language.
  func testEachEmbeddedRootHasTheDirectionOfItsOwnLanguage() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let controller = UIViewController()
    window.rootViewController = controller
    window.makeKeyAndVisible()
    let arabic = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 200, height: 100))
    let english = BakeNativeRootView(frame: CGRect(x: 30, y: 400, width: 200, height: 100))
    defer { arabic.destroy(); english.destroy() }
    controller.view.addSubview(arabic)
    controller.view.addSubview(english)

    XCTAssertEqual(try open(arabic, locales: #"["en","ar"]"#, language: "ar"), ["ar,rtl,BakeNativeRootView.language"])
    XCTAssertEqual(try open(english, locales: #"["en","ar"]"#, language: "en"), ["en,ltr,BakeNativeRootView.language"])
    window.layoutIfNeeded()

    func left(_ root: BakeNativeRootView) throws -> CGFloat {
      let row = try XCTUnwrap(root.pageContentView.subviews.first)
      let child = try XCTUnwrap(row.subviews.first)
      return child.convert(child.bounds, to: window).minX
    }
    XCTAssertEqual(try left(arabic), 30 + 200 - 40, accuracy: 0.5)
    XCTAssertEqual(try left(english), 30, accuracy: 0.5)

    // A running root keeps its language.
    arabic.language = "en"
    XCTAssertTrue(arabic.locale.isRightToLeft)
  }

  /// The language set after `destroy()`: nothing is read, and nothing reaches the runtime (#890).
  func testAClosedRootReadsAndSetsNoLanguage() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 120, width: 200, height: 100))
    XCTAssertEqual(try open(root, locales: #"["en","ar"]"#, language: "ar").count, 1)
    // As a function further out that still runs has it.
    let runtime = try XCTUnwrap(root.runtime)
    let key = root.locale.savedKey
    root.destroy()
    root.host.onSaveLocale = nil

    XCTAssertEqual(try open(root, locales: #"["en","ar"]"#, language: "en"), [])
    root.giveLocale(to: runtime)
    XCTAssertEqual(root.locale.savedKey, key, "the other bundle's key was not read")
    XCTAssertTrue(root.locale.isRightToLeft, "the language of the page that ended")
    XCTAssertNil(root.host.onSaveLocale)
    XCTAssertNil(root.runtime)
  }
  #endif
}
