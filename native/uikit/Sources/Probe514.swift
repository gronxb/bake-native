#if canImport(UIKit)
@MainActor
enum Probe514 {
  static var measured = 0
  static var afterMeasure = 0
  static var finalPrepare = 0
  static var applied = 0

  static func reset() {
    measured = 0
    afterMeasure = 0
    finalPrepare = 0
    applied = 0
  }
}
#endif
