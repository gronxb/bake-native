#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import SwiftUI
import UIKit
import XCTest

@MainActor
final class ProbeR2Tests: PageAppearanceTestCase {
  private func shoot(_ window: UIWindow, _ name: String) {
    let png = UIGraphicsImageRenderer(bounds: CGRect(x: 0, y: 0, width: 390, height: 260)).pngData { _ in
      window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
    }
    let dir = ProcessInfo.processInfo.environment["PROBE_DIR"] ?? NSTemporaryDirectory()
    try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
  }
  private func name(_ c: UIColor) -> String {
    var w: CGFloat = 0, a: CGFloat = 0
    guard c.getWhite(&w, alpha: &a) else { return "\(c)" }
    return w < 0.3 ? "BLACK" : w > 0.7 ? "WHITE" : "gray"
  }

  func testFixedLight() async throws {
    let css = "body { background-color: #ffffff } "
      + ".next { position: absolute; top: 0; left: 0; width: 390px; height: 700px; background-color: #ffffff }"
    for place in ["vc", "nav"] {
      for (what, extra) in [("plain", ""), ("white background", ##","backgroundColor":"#ffffff""##)] {
        let screen = try makeScreen(css, systemDark: true, header: extra) { vc, nav in
          if place == "vc" { vc.overrideUserInterfaceStyle = .light } else { nav.overrideUserInterfaceStyle = .light }
        }
        await screen.settle()
        try await Task.sleep(nanoseconds: 200_000_000)
        print("PROBE2 fixed on \(place), Header \(what), root page: \(titleColors("Page", in: screen.nav.navigationBar).map(name)) status=\(screen.root.preferredStatusBarStyle.rawValue)")
        shoot(screen.window, "fixed-\(place)-\(what.prefix(5))-root")
        let page = try screen.addPage(className: "next")
        let header = BakeHeaderView(frame: .zero)
        header.applyPayload("{\"title\":\"Next\"\(extra)}")
        page.addSubview(header)
        page.removeFromSuperview()
        let destination = BakePageController()
        destination.install(page, from: screen.root, in: screen.nav)
        screen.nav.pushViewController(destination, animated: false)
        await screen.settle()
        try await Task.sleep(nanoseconds: 200_000_000)
        print("PROBE2 fixed on \(place), Header \(what), pushed page: \(titleColors("Next", in: screen.nav.navigationBar).map(name)) status=\(destination.preferredStatusBarStyle.rawValue)")
        shoot(screen.window, "fixed-\(place)-\(what.prefix(5))-pushed")
        screen.close()
      }
    }
  }

  final class Receipts: UIViewController {
    let root = BakeNativeRootView()
    override func loadView() { view = root }
    override var preferredStatusBarStyle: UIStatusBarStyle { root.preferredStatusBarStyle }
  }
  final class AppNav: UINavigationController {
    override var childForStatusBarStyle: UIViewController? { topViewController }
  }
  struct Screen1: UIViewControllerRepresentable {
    let vc: Receipts
    func makeUIViewController(context: Context) -> Receipts { vc }
    func updateUIViewController(_ controller: Receipts, context: Context) {}
  }
  struct OwnNav: UIViewControllerRepresentable {
    let vc: Receipts
    func makeUIViewController(context: Context) -> AppNav { AppNav(rootViewController: vc) }
    func updateUIViewController(_ controller: AppNav, context: Context) {}
  }
  struct JustView: UIViewRepresentable {
    let vc: Receipts
    func makeUIView(context: Context) -> BakeNativeRootView { vc.root }
    func updateUIView(_ view: BakeNativeRootView, context: Context) {}
  }

  private func navs(_ vc: UIViewController) -> [UINavigationController] {
    (vc is UINavigationController ? [vc as! UINavigationController] : []) + vc.children.flatMap(navs)
  }

  func testSwiftUI() async throws {
    guard #available(iOS 16.0, *) else { return }
    for kind in ["first", "stack", "stack-edge", "stack-view", "tab", "own-nav", "own-nav-in-stack"] {
      for dark in [false, true] {
        for optIn in [false, true] {
          for hasHeader in [false, true] {
            let vc = Receipts()
            vc.navigationItem.title = "Host"
            vc.root.syncsHostSystemChrome = optIn
            func stack<V: View>(_ v: V, hidden: Bool = false) -> AnyView {
              AnyView(NavigationStack(path: .constant([1])) {
                Text("List").navigationDestination(for: Int.self) { _ in
                  v.navigationTitle("Host").navigationBarTitleDisplayMode(.inline).toolbar(hidden ? .hidden : .visible, for: .navigationBar)
                }
              })
            }
            let view: AnyView
            switch kind {
            case "first":
              view = AnyView(NavigationStack { Screen1(vc: vc).ignoresSafeArea().navigationTitle("Host").navigationBarTitleDisplayMode(.inline) })
            case "tab":
              view = AnyView(TabView {
                NavigationStack { Screen1(vc: vc).ignoresSafeArea().navigationTitle("Host").navigationBarTitleDisplayMode(.inline) }
                  .tabItem { Text("One") }
              })
            case "stack": view = stack(Screen1(vc: vc))
            case "stack-edge": view = stack(Screen1(vc: vc).ignoresSafeArea())
            case "stack-view": view = stack(JustView(vc: vc).ignoresSafeArea())
            case "own-nav": view = AnyView(OwnNav(vc: vc).ignoresSafeArea())
            default: view = stack(OwnNav(vc: vc).ignoresSafeArea(), hidden: true)
            }
            let host = UIHostingController(rootView: view)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
            window.overrideUserInterfaceStyle = dark ? .light : .dark
            window.rootViewController = host; window.makeKeyAndVisible(); window.layoutIfNeeded()
            try await Task.sleep(nanoseconds: 400_000_000)
            let root = vc.root
            root.syncEnvironment()
            let css = "body { background-color: \(dark ? "#0b0e14" : "#f3f7f7") }"
            if let doc = root.doc { XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0) }
            if hasHeader {
              let header = BakeHeaderView(frame: .zero)
              header.applyPayload(#"{"title":"Page","rightItems":[{"id":"save","title":"Save"}]}"#)
              root.pageContentView.addSubview(header)
              root.syncHeaderChrome()
            }
            for _ in 0..<3 {
              root.simulateCommitForTesting()
              window.layoutIfNeeded()
              try await Task.sleep(nanoseconds: 100_000_000)
            }
            var current: UIViewController = host
            while let next = current.childForStatusBarStyle { current = next }
            func labels(_ v: UIView) -> [UILabel] { (v as? UILabel).map { [$0] } ?? v.subviews.flatMap(labels) }
            let bars = navs(host).filter { !$0.isNavigationBarHidden }.map(\.navigationBar)
            let titles = bars.flatMap(labels).filter { ["Host", "Page", "Save"].contains($0.text ?? "") }
              .map { "\($0.text!)=\(name($0.textColor.resolvedColor(with: $0.traitCollection)))" }
            print("PROBE2 swiftui \(kind) page=\(dark ? "dark" : "light") system=\(dark ? "light" : "dark") optIn=\(optIn) header=\(hasHeader): titles=\(titles) hosted=\(root.isHostingExternalHeader) rootDark=\(root.overrideUserInterfaceStyle == .dark) status=\(type(of: current)):\(current.preferredStatusBarStyle.rawValue) wants=\(root.preferredStatusBarStyle.rawValue) frame=\(root.convert(root.bounds, to: nil)) window=\(root.window != nil)")
            shoot(window, "swiftui-\(kind)-\(dark ? "dark" : "light")-opt\(optIn ? 1 : 0)-header\(hasHeader ? 1 : 0)")
            root.destroy()
            window.isHidden = true
            window.rootViewController = nil
          }
        }
      }
    }
  }
}
#endif
