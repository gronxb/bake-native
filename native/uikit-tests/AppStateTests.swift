#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class AppStateTests: XCTestCase {
  func testHiddenCardStaysHiddenWhenTheAppResumes() {
    let a = BakeNativeRootView()
    let b = BakeNativeRootView()
    defer { a.destroy(); b.destroy() }
    a.isHidden = true
    XCTAssertEqual(a.lastVisibilitySent, "hidden")
    XCTAssertEqual(b.lastVisibilitySent, "visible")
    NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
    XCTAssertEqual(a.lastVisibilitySent, "hidden")
    XCTAssertEqual(b.lastVisibilitySent, "visible")
    a.isHidden = false
    XCTAssertEqual(a.lastVisibilitySent, "visible")
  }

  func testSiblingChangesGlobalEligibilityAcrossHermesRealms() {
    let js = """
      function report() { console.log("eligible=" + globalThis.__bakeHasAppRoot) }
      globalThis.__bnHostListeners["probe"] = [report];
      report();
    """
    let size = CGSize(width: 390, height: 844)
    let app = BakeNativeRootView(frame: CGRect(origin: .zero, size: size))
    let card = BakeNativeRootView(frame: app.frame)
    defer { app.destroy() }
    var appLog: [String] = []
    var cardLog: [String] = []
    app.isAppRoot = true
    app.onJsLog = { _, msg in appLog.append(msg) }
    card.onJsLog = { _, msg in cardLog.append(msg) }
    app.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: size, deferHermes: false)
    card.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: size, deferHermes: false)
    app.sendEvent("probe")
    card.destroy()
    app.sendEvent("probe")
    XCTAssertEqual(appLog.filter { $0.hasPrefix("eligible=") }, ["eligible=true", "eligible=false", "eligible=true"])
    XCTAssertEqual(cardLog.filter { $0.hasPrefix("eligible=") }, ["eligible=false"])
  }
}
#endif
