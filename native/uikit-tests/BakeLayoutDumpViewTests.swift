#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class BakeLayoutDumpViewTests: XCTestCase {
  private func makeWindowAndRoot() -> (UIWindow, BakeNativeRootView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    let root = BakeNativeRootView(frame: window.bounds)
    root.ignoresSafeArea = true
    owner.view = root
    window.rootViewController = owner
    window.makeKeyAndVisible()
    root.layoutIfNeeded()
    return (window, root)
  }

  func testClippedViewUnderClipsToBoundsReportsRealClippedVisibleBounds() throws {
    let (window, root) = makeWindowAndRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }

    // Reproduce #392: an anchored overlay menu (66pt tall) trapped inside a 4pt clipsToBounds ancestor.
    let clipper = UIView(frame: CGRect(x: 40, y: 239, width: 200, height: 4))
    clipper.clipsToBounds = true
    let menu = UIView(frame: CGRect(x: 0, y: 2, width: 200, height: 66))
    clipper.addSubview(menu)
    root.pageContentView.addSubview(clipper)

    let snap = root.e2eViewSnapshot(for: menu)
    XCTAssertTrue(snap.inWindow)
    XCTAssertFalse(snap.isHidden)
    XCTAssertEqual(snap.effectiveAlpha, 1.0, accuracy: 0.001)
    XCTAssertTrue(snap.isVisibleOnScreen)
    XCTAssertEqual(snap.windowFrame, CGRect(x: 40, y: 241, width: 200, height: 66))
    XCTAssertEqual(snap.clippedWindowFrame, CGRect(x: 40, y: 241, width: 200, height: 2))
    XCTAssertEqual(snap.innerClippedDocumentFrame, CGRect(x: 40, y: 241, width: 200, height: 2))

    let rawJson = """
      {
        "nodes": [
          { "path": "0/0", "role": "box", "rect": [40, 241, 200, 66], "node_ptr": 77 }
        ]
      }
      """
    let enriched = try XCTUnwrap(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: rawJson,
        defaultFontFamily: ".SFUI",
        displayScale: 3.0,
        fontScale: 1.0,
        contentSizeCategory: "UICTContentSizeCategoryL",
        resolveNodeFontFamily: { _ in nil },
        resolveNodeViewSnapshot: { ptr in ptr == 77 ? snap : nil }
      )
    )
    let nodes = try XCTUnwrap(enriched["nodes"] as? [[String: Any]])
    XCTAssertEqual(nodes[0]["clipped"] as? Bool, true)
    XCTAssertEqual(nodes[0]["viewFrame"] as? [Double], [40, 241, 200, 66])
    XCTAssertEqual(nodes[0]["visibleFrame"] as? [Double], [40, 241, 200, 2])
    XCTAssertEqual(nodes[0]["visibleRect"] as? [Double], [40, 241, 200, 2])
  }

  func testHiddenAndZeroAlphaViewsReportNotOnScreenAndZeroRect() throws {
    let (window, root) = makeWindowAndRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let hiddenView = UIView(frame: CGRect(x: 16, y: 40, width: 120, height: 48))
    hiddenView.isHidden = true
    root.pageContentView.addSubview(hiddenView)

    let hiddenAncestor = UIView(frame: CGRect(x: 0, y: 100, width: 200, height: 80))
    hiddenAncestor.isHidden = true
    let childOfHidden = UIView(frame: CGRect(x: 10, y: 10, width: 80, height: 30))
    hiddenAncestor.addSubview(childOfHidden)
    root.pageContentView.addSubview(hiddenAncestor)

    let zeroAlphaView = UIView(frame: CGRect(x: 16, y: 200, width: 120, height: 48))
    zeroAlphaView.alpha = 0
    root.pageContentView.addSubview(zeroAlphaView)

    let hiddenSnap = root.e2eViewSnapshot(for: hiddenView)
    XCTAssertTrue(hiddenSnap.inWindow)
    XCTAssertTrue(hiddenSnap.isHidden)
    XCTAssertFalse(hiddenSnap.isVisibleOnScreen)
    XCTAssertEqual(hiddenSnap.clippedWindowFrame, .zero)

    let childSnap = root.e2eViewSnapshot(for: childOfHidden)
    XCTAssertTrue(childSnap.inWindow)
    XCTAssertTrue(childSnap.isHidden)
    XCTAssertFalse(childSnap.isVisibleOnScreen)
    XCTAssertEqual(childSnap.clippedWindowFrame, .zero)

    let alphaSnap = root.e2eViewSnapshot(for: zeroAlphaView)
    XCTAssertTrue(alphaSnap.inWindow)
    XCTAssertFalse(alphaSnap.isHidden)
    XCTAssertEqual(alphaSnap.effectiveAlpha, 0, accuracy: 0.0001)
    XCTAssertFalse(alphaSnap.isVisibleOnScreen)
    XCTAssertEqual(alphaSnap.clippedWindowFrame, .zero)

    let rawJson = """
      {
        "nodes": [
          { "path": "0", "role": "box", "rect": [16, 40, 120, 48], "node_ptr": 1 },
          { "path": "1", "role": "box", "rect": [10, 110, 80, 30], "node_ptr": 2 },
          { "path": "2", "role": "box", "rect": [16, 200, 120, 48], "node_ptr": 3 }
        ]
      }
      """
    let enriched = try XCTUnwrap(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: rawJson,
        defaultFontFamily: ".SFUI",
        displayScale: 3.0,
        fontScale: 1.0,
        contentSizeCategory: "UICTContentSizeCategoryL",
        resolveNodeFontFamily: { _ in nil },
        resolveNodeViewSnapshot: { ptr in
          switch ptr {
          case 1: return hiddenSnap
          case 2: return childSnap
          case 3: return alphaSnap
          default: return nil
          }
        }
      )
    )
    let nodes = try XCTUnwrap(enriched["nodes"] as? [[String: Any]])
    for idx in 0..<3 {
      XCTAssertEqual(nodes[idx]["onScreen"] as? Bool, false)
      XCTAssertEqual(nodes[idx]["rect"] as? [Double], [0, 0, 0, 0])
      XCTAssertEqual(nodes[idx]["visibleFrame"] as? [Double], [0, 0, 0, 0])
    }
  }

  func testUnattachedViewWithNilWindowReportsNotInWindowAndZeroBounds() throws {
    let (window, root) = makeWindowAndRoot()
    defer {
      root.destroy()
      window.isHidden = true
    }

    let detached = UIView(frame: CGRect(x: 20, y: 30, width: 160, height: 60))
    XCTAssertNil(detached.window)

    let snap = root.e2eViewSnapshot(for: detached)
    XCTAssertFalse(snap.inWindow)
    XCTAssertFalse(snap.isVisibleOnScreen)
    XCTAssertEqual(snap.windowFrame, .zero)
    XCTAssertEqual(snap.clippedWindowFrame, .zero)

    let rawJson = """
      {
        "nodes": [
          { "path": "0", "role": "box", "rect": [20, 30, 160, 60], "node_ptr": 99 }
        ]
      }
      """
    let enriched = try XCTUnwrap(
      BakeLayoutDumpLogic.enrichLayoutDump(
        jsonString: rawJson,
        defaultFontFamily: ".SFUI",
        displayScale: 3.0,
        fontScale: 1.0,
        contentSizeCategory: "UICTContentSizeCategoryL",
        resolveNodeFontFamily: { _ in nil },
        resolveNodeViewSnapshot: { ptr in ptr == 99 ? snap : nil }
      )
    )
    let nodes = try XCTUnwrap(enriched["nodes"] as? [[String: Any]])
    XCTAssertEqual(nodes[0]["inWindow"] as? Bool, false)
    XCTAssertEqual(nodes[0]["onScreen"] as? Bool, false)
    XCTAssertEqual(nodes[0]["rect"] as? [Double], [0, 0, 0, 0])
    XCTAssertEqual(nodes[0]["viewFrame"] as? [Double], [0, 0, 0, 0])
    XCTAssertEqual(nodes[0]["visibleFrame"] as? [Double], [0, 0, 0, 0])
  }

  func testPresentedOverlayWindowReportsWindowCoordinatesAndPresentedFlag() {
    let (window, root) = makeWindowAndRoot()
    let overlayWindow = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    overlayWindow.isHidden = false
    defer {
      root.destroy()
      window.isHidden = true
      overlayWindow.isHidden = true
    }

    let overlayCard = UIView(frame: CGRect(x: 24, y: 120, width: 342, height: 220))
    overlayWindow.addSubview(overlayCard)

    let snap = root.e2eViewSnapshot(for: overlayCard)
    XCTAssertTrue(snap.inWindow)
    XCTAssertTrue(snap.inPresentedWindow)
    XCTAssertTrue(snap.isVisibleOnScreen)
    XCTAssertEqual(snap.windowFrame, CGRect(x: 24, y: 120, width: 342, height: 220))
    XCTAssertEqual(snap.clippedWindowFrame, CGRect(x: 24, y: 120, width: 342, height: 220))
    XCTAssertEqual(snap.documentFrame, CGRect(x: 24, y: 120, width: 342, height: 220))
  }
}
#endif
