#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The promise to the host app: when our page is gone, its bar, its bar's look and its controllers
/// are what they are in the same app that never showed a page, also when the system switched between
/// light and dark in between.
@MainActor
final class HostRestoredTests: PageAppearanceTestCase {
  /// A host app: a list, and a screen "Host" pushed over it.
  @MainActor
  private final class App {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let list = UIViewController()
    let screen = UIViewController()
    let nav: UINavigationController

    init(systemDark: Bool, look: (UIViewController, UINavigationController) -> Void) {
      nav = UINavigationController(rootViewController: list)
      list.navigationItem.title = "List"
      list.view.backgroundColor = .systemBackground
      screen.navigationItem.title = "Host"
      screen.view.backgroundColor = .systemBackground
      look(screen, nav)
      window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      window.rootViewController = nav
      window.makeKeyAndVisible()
      nav.pushViewController(screen, animated: false)
      window.layoutIfNeeded()
    }

    func settle(_ root: BakeNativeRootView? = nil) async {
      window.layoutIfNeeded()
      if root?.window != nil { root?.simulateCommitForTesting() }
      await drainMainQueue()
      window.layoutIfNeeded()
      nav.navigationBar.layoutIfNeeded()
      await drainMainQueue()
    }

    func close() {
      window.isHidden = true
      window.rootViewController = nil
    }

    /// Everything of the host that a page can reach, by name.
    func state() -> [String: NSObject] {
      func value(_ object: NSObject?) -> NSObject { object ?? NSNull() }
      let bar = nav.navigationBar
      var state: [String: NSObject] = [
        "bar.standard": value(bar.standardAppearance), "bar.scrollEdge": value(bar.scrollEdgeAppearance),
        "bar.compact": value(bar.compactAppearance), "bar.compactScrollEdge": value(bar.compactScrollEdgeAppearance),
        "bar.tint": value(bar.tintColor), "bar.barTint": value(bar.barTintColor),
        "bar.style": bar.barStyle.rawValue as NSNumber, "bar.translucent": bar.isTranslucent as NSNumber,
        "bar.largeTitles": bar.prefersLargeTitles as NSNumber,
        "bar.override": bar.overrideUserInterfaceStyle.rawValue as NSNumber,
        "bar.traits": bar.traitCollection.userInterfaceStyle.rawValue as NSNumber,
        "nav.override": nav.overrideUserInterfaceStyle.rawValue as NSNumber,
        "nav.barHidden": nav.isNavigationBarHidden as NSNumber,
      ]
      for (name, vc) in [("list", list), ("screen", screen)] {
        let item = vc.navigationItem
        state["\(name).standard"] = value(item.standardAppearance)
        state["\(name).scrollEdge"] = value(item.scrollEdgeAppearance)
        state["\(name).compact"] = value(item.compactAppearance)
        state["\(name).compactScrollEdge"] = value(item.compactScrollEdgeAppearance)
        state["\(name).title"] = value(item.title.map { $0 as NSString })
        state["\(name).override"] = vc.overrideUserInterfaceStyle.rawValue as NSNumber
        state["\(name).view.override"] = vc.view.overrideUserInterfaceStyle.rawValue as NSNumber
        state["\(name).view.background"] = value(vc.view.backgroundColor)
        state["\(name).contentScrollView"] = value(vc.contentScrollView(for: .top))
      }
      return state
    }
  }

  private enum Leaves { case viewRemoved, screenPopped }

  private func open(_ css: String, header: String?, in app: App) throws -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: app.screen.view.bounds)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    app.screen.view.addSubview(root)
    app.window.layoutIfNeeded()
    root.syncEnvironment()
    let doc = try XCTUnwrap(root.doc)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    if let header {
      let view = BakeHeaderView(frame: .zero)
      view.applyPayload("{\"title\":\"Page\"\(header)}")
      XCTAssertNotNil(view.spec, header)
      root.pageContentView.addSubview(view)
      root.syncHeaderChrome()
    }
    return root
  }

  /// `pageIsGone` false: the host popped a screen that still contains our view. Only what other screens
  /// share must be the host's then. The popped screen would show the page again, with its title and look.
  private func assertSame(
    _ app: App, _ control: App, title: String, pageIsGone: Bool = true, _ what: String, line: UInt
  ) {
    let states = [app.state(), control.state()].map { state in
      state.filter { pageIsGone || !$0.key.hasPrefix("screen.") }
    }
    let (mine, wanted) = (states[0], states[1])
    XCTAssertEqual(Set(mine.keys), Set(wanted.keys), what, line: line)
    for (key, value) in wanted {
      XCTAssertEqual(mine[key], value, "\(key): \(what)", line: line)
    }
    XCTAssertEqual(
      titleColors(title, in: app.nav.navigationBar), titleColors(title, in: control.nav.navigationBar),
      "the title as drawn: \(what)", line: line
    )
  }

  private func assertRestored(
    _ looks: [(String, (UIViewController, UINavigationController) -> Void)], line: UInt = #line
  ) async throws {
    for (name, look) in looks {
      for css in [Self.lightPage, Self.darkPage] {
        for header in [nil, "", ##","backgroundColor":"#112233","tintColor":"#ff0000""##] {
          for (switches, leaves) in [([true, false], .viewRemoved), ([true], .viewRemoved), ([true], .screenPopped),
                                     ([false], .screenPopped), ([], .viewRemoved)] as [([Bool], Leaves)] {
            let what = "\(name), \(css), header \(header ?? "none"), system dark after a light start: "
              + "\(switches), \(leaves)"
            let app = App(systemDark: false, look: look)
            let control = App(systemDark: false, look: look)
            let root = try open(css, header: header, in: app)
            await app.settle(root)
            for systemDark in switches {
              for one in [app, control] { one.window.overrideUserInterfaceStyle = systemDark ? .dark : .light }
              await app.settle(root)
              await control.settle()
            }
            switch leaves {
            case .viewRemoved: root.removeFromSuperview()
            case .screenPopped: for one in [app, control] { one.nav.popViewController(animated: false) }
            }
            await app.settle()
            await control.settle()

            let removed = leaves == .viewRemoved
            assertSame(app, control, title: removed ? "Host" : "List", pageIsGone: removed, what, line: line)
            root.destroy()
            app.close()
            control.close()
          }
        }
      }
    }
  }

  func testAHostWithTheSystemsBarIsAsBefore() async throws {
    try await assertRestored([("the system's bar", { _, _ in })])
  }

  func testAHostThatStyledItsBarIsAsBefore() async throws {
    let own = hostAppearance()
    let adaptive = UINavigationBarAppearance()
    adaptive.configureWithOpaqueBackground()
    adaptive.backgroundColor = .systemBackground
    try await assertRestored([
      ("a look on the item", { vc, _ in
        vc.navigationItem.standardAppearance = own
        vc.navigationItem.scrollEdgeAppearance = own
      }),
      ("a look on the bar", { _, nav in
        nav.navigationBar.standardAppearance = adaptive
        nav.navigationBar.scrollEdgeAppearance = adaptive
      }),
      ("a tint", { _, nav in nav.navigationBar.tintColor = .green }),
    ])
  }

  func testAHostThatFixedAStyleIsAsBefore() async throws {
    try await assertRestored([
      ("light on the screen", { vc, _ in vc.overrideUserInterfaceStyle = .light }),
      ("dark on the navigation controller", { _, nav in nav.overrideUserInterfaceStyle = .dark }),
    ])
  }

  /// What the host sets while our page is open is there when the page is gone.
  func testWhatTheHostChangedMeanwhileStays() async throws {
    let own = hostAppearance()
    let changes: [(String, (App) -> Void)] = [
      ("a look on the item", { app in
        app.screen.navigationItem.standardAppearance = own
        app.screen.navigationItem.scrollEdgeAppearance = own
      }),
      ("a look on the bar", { app in
        app.nav.navigationBar.standardAppearance = own
        app.nav.navigationBar.scrollEdgeAppearance = own
      }),
      ("a tint", { app in app.nav.navigationBar.tintColor = .green }),
      ("a title", { app in app.screen.navigationItem.title = "New" }),
      ("a style", { app in app.nav.overrideUserInterfaceStyle = .dark }),
    ]
    for (name, change) in changes {
      for css in [Self.lightPage, Self.darkPage] {
        for header in [nil, ""] {
          for updates in [false, true] {
            // A `Header` owns the title while it is there.
            if header != nil, name == "a title" { continue }
            let what = "\(name), \(css), header \(header ?? "none"), the page updates after it: \(updates)"
            let (app, control) = (App(systemDark: false) { _, _ in }, App(systemDark: false) { _, _ in })
            let root = try open(css, header: header, in: app)
            await app.settle(root)
            for one in [app, control] { change(one) }
            if updates { await app.settle(root) }
            root.removeFromSuperview()
            await app.settle()
            await control.settle()
            assertSame(app, control, title: name == "a title" ? "New" : "Host", what, line: #line)
            root.destroy()
            app.close()
            control.close()
          }
        }
      }
    }
  }

  /// Two of our pages on one screen, the second over the first. Whichever goes first, the host's
  /// bar is its own again after the other one.
  func testTwoPagesClosedInEitherOrderLeaveTheHostAsBefore() async throws {
    let own = hostAppearance()
    let looks: [(String, (UIViewController, UINavigationController) -> Void)] = [
      ("the system's bar", { _, _ in }),
      ("a look on the item", { vc, _ in vc.navigationItem.standardAppearance = own }),
      ("a tint", { _, nav in nav.navigationBar.tintColor = .green }),
    ]
    let colors = ##","backgroundColor":"#112233","tintColor":"#ff0000""##
    for (name, look) in looks {
      for pages in [[Self.lightPage, Self.darkPage], [Self.darkPage, Self.lightPage], [Self.darkPage, Self.darkPage]] {
        for headers in [[nil, nil], ["", nil], [colors, ""], ["", colors]] as [[String?]] {
          for upperFirst in [true, false] {
            let what = "\(name), \(pages), headers \(headers.map { $0 ?? "none" }), upper first: \(upperFirst)"
            let (app, control) = (App(systemDark: false, look: look), App(systemDark: false, look: look))
            var roots: [BakeNativeRootView] = []
            for (css, header) in zip(pages, headers) {
              roots.append(try open(css, header: header, in: app))
              await app.settle(roots.last)
            }
            for root in upperFirst ? roots.reversed() : roots {
              root.removeFromSuperview()
              await app.settle()
            }
            await control.settle()
            assertSame(app, control, title: "Host", what, line: #line)
            for root in roots { root.destroy() }
            app.close()
            control.close()
          }
        }
      }
    }
  }

  /// A screen of the host over our page has the host's bar. Under it the page keeps its title, which
  /// the back button shows, and has its bar again after the pop.
  func testAScreenPushedOverAPageHasTheHostsBar() async throws {
    let colors = ##","backgroundColor":"#112233","tintColor":"#ff0000""##
    for css in [Self.lightPage, Self.darkPage] {
      for header in ["", colors] {
        let what = "\(css), header \(header)"
        let (app, control) = (App(systemDark: false) { _, _ in }, App(systemDark: false) { _, _ in })
        let root = try open(css, header: header, in: app)
        await app.settle(root)
        let tint = app.nav.navigationBar.tintColor
        let looks = [app.screen.navigationItem.standardAppearance, app.screen.navigationItem.scrollEdgeAppearance]
        for one in [app, control] {
          let next = UIViewController()
          next.navigationItem.title = "Next"
          next.view.backgroundColor = .systemBackground
          one.nav.pushViewController(next, animated: false)
          await one.settle()
        }
        XCTAssertEqual(app.screen.navigationItem.title, "Page", "covered: \(what)")
        let (mine, wanted) = (app.state(), control.state())
        for (key, value) in wanted where key.hasPrefix("bar.") || key.hasPrefix("nav.") {
          XCTAssertEqual(mine[key], value, "\(key), covered: \(what)")
        }
        XCTAssertEqual(
          titleColors("Next", in: app.nav.navigationBar), titleColors("Next", in: control.nav.navigationBar), what
        )
        app.nav.popViewController(animated: false)
        await app.settle(root)
        XCTAssertEqual(app.screen.navigationItem.title, "Page", "back: \(what)")
        XCTAssertEqual(app.nav.navigationBar.tintColor, tint, "back: \(what)")
        XCTAssertEqual(
          [app.screen.navigationItem.standardAppearance, app.screen.navigationItem.scrollEdgeAppearance], looks,
          "back: \(what)"
        )
        root.destroy()
        app.close()
        control.close()
      }
    }
  }
}
#endif
