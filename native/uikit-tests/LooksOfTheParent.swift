#if canImport(UIKit)
@testable import BakeNativeKit

// Only for the run on the parent: nobody listens to CoreText there.
extension BakeFontRegistry { static var looks: Int { 0 } }
extension BakeInstalledFonts {
  func haveChanged() -> Bool { false }
  var askedNames: Int { 0 }
}
#endif
