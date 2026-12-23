#if canImport(UIKit)
@testable import BakeNativeKit
import SwiftUI
import UIKit
import XCTest

@MainActor
final class ProbeFixedLookTests: PageAppearanceTestCase {
  func testPrint() async throws {
    let follows = "body { background-color: #ffffff } @media (prefers-color-scheme: dark) { body { background-color: #000000 } }"
    for place in ["none", "vc", "nav"] {
      for (name, css) in [("light", Self.lightPage), ("dark", Self.darkPage), ("follows", follows)] {
        for header in [nil, ""] {
          let screen = try makeScreen(css, systemDark: true, header: header) { vc, nav in
            if place == "vc" { vc.overrideUserInterfaceStyle = .light }
            if place == "nav" { nav.overrideUserInterfaceStyle = .light }
          }
          await screen.settle()
          let title = header == nil ? "Host" : "Page"
          let colors = try titleColors(title, in: screen)
          print("PROBE fixed=\(place) page=\(name) \(title): \(colors) bar=\(screen.nav.navigationBar.traitCollection.userInterfaceStyle.rawValue) status=\(screen.root.preferredStatusBarStyle.rawValue) isDark=\(screen.root.pageIsDark()) item=\(screen.vc.navigationItem.standardAppearance != nil)")
          screen.close()
        }
      }
    }
    // The same host without a page of ours.
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let vc = UIViewController(); vc.navigationItem.title = "Host"; vc.overrideUserInterfaceStyle = .light
    let nav = UINavigationController(rootViewController: vc)
    window.overrideUserInterfaceStyle = .dark; window.rootViewController = nav; window.makeKeyAndVisible(); window.layoutIfNeeded()
    try await Task.sleep(nanoseconds: 200_000_000)
    print("PROBE plain host, vc fixed light: \(titleColors("Host", in: nav.navigationBar))")
    window.isHidden = true
  }

  final class Light: UIViewController {
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
  }
  final class Asks: UINavigationController {
    override var childForStatusBarStyle: UIViewController? { topViewController }
  }

  struct Wrap: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Light { Light() }
    func updateUIViewController(_ controller: Light, context: Context) {}
  }

  func testPrintSwiftUIStatusBar() async throws {
    let plain = UIHostingController(rootView: AnyView(Wrap().ignoresSafeArea()))
    let pushed = UIHostingController(rootView: AnyView(NavigationView { Wrap().ignoresSafeArea() }.navigationViewStyle(.stack)))
    for (name, host) in [("plain", plain), ("in a navigation view", pushed)] {
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      window.overrideUserInterfaceStyle = .light
      window.rootViewController = host; window.makeKeyAndVisible(); window.layoutIfNeeded()
      try await Task.sleep(nanoseconds: 300_000_000)
      var current: UIViewController = host
      while let next = current.childForStatusBarStyle { current = next }
      print("PROBE SwiftUI \(name): asks \(type(of: current)) style=\(current.preferredStatusBarStyle.rawValue)")
      window.isHidden = true
    }
  }

  func testPrintStatusBar() async throws {
    for asks in [false, true] {
      for hidden in [true, false] {
        for styled in [false, true] {
          let vc = Light()
          vc.navigationItem.title = "Host"
          if styled {
            vc.navigationItem.standardAppearance = BakeBarStyle.dark.standardAppearance()
            vc.navigationItem.scrollEdgeAppearance = BakeBarStyle.dark.scrollEdgeAppearance()
          }
          let nav = asks ? Asks(rootViewController: vc) : UINavigationController(rootViewController: vc)
          nav.isNavigationBarHidden = hidden
          let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
          window.overrideUserInterfaceStyle = .light
          window.rootViewController = nav; window.makeKeyAndVisible(); window.layoutIfNeeded()
          try await Task.sleep(nanoseconds: 100_000_000)
          print("PROBE status: overrides child=\(asks) bar hidden=\(hidden) styled=\(styled) child=\(String(describing: nav.childForStatusBarStyle.map { type(of: $0) })) nav's own=\(nav.preferredStatusBarStyle.rawValue)")
          window.isHidden = true
        }
      }
    }
  }
}
#endif
