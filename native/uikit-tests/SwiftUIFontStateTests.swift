#if canImport(UIKit)
@testable import BakeNativeKit
import SwiftUI
import UIKit
import XCTest

/// A view inside a system font keeps its state when the weight around it changes (#564).
@MainActor
final class SwiftUIFontStateTests: XCTestCase {
  private final class Model: ObservableObject {
    @Published var trait = SUIFontTrait.Trait.bold
    var states: Set<UUID> = []
    var fonts: Set<Font> = []
  }

  private struct Probe: View {
    let model: Model
    @State private var state = UUID()
    @Environment(\.font) private var font

    var body: some View {
      model.states.insert(state)
      if let font { model.fonts.insert(font) }
      return Text("WiWiWi")
    }
  }

  private struct Page: View {
    @ObservedObject var model: Model

    var body: some View {
      Probe(model: model)
        .modifier(SUIOtherFont(font: .system(size: 40)))
        .modifier(SUIFontTrait(trait: model.trait))
        .modifier(SUIBundleFont(fonts: .unopened, family: "Brand", weight: nil, size: 40))
    }
  }

  func testAChangeBetweenBoldAndAWeightKeepsTheStateInside() {
    let model = Model()
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    window.rootViewController = UIHostingController(rootView: Page(model: model))
    window.isHidden = false
    defer { window.isHidden = true }
    show(window)
    for trait in [SUIFontTrait.Trait.weight("light"), .bold, .italic, .weight("bold")] {
      model.trait = trait
      show(window)
    }
    XCTAssertEqual(model.fonts.count, 4, "SETUP: bold, light, italic and a bold weight are four fonts")
    XCTAssertEqual(model.states.count, 1)
  }

  private func show(_ window: UIWindow) {
    window.layoutIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
  }
}
#endif
