import Foundation

/// `viewport-fit` (CSS Round Display) of the app's own page, as manifest.json has it.
enum BakeViewportFit {
  private struct Manifest: Decodable {
    let viewportFit: String?
  }

  /// What a loaded bundle makes of `ignoresSafeArea`, or nil when the bundle does not decide: the
  /// value is the host's own, or the root is not the app's page but a part of another app.
  static func ignoresSafeArea(manifest: Data?, isAppRoot: Bool, setByHost: Bool) -> Bool? {
    guard isAppRoot, !setByHost else { return nil }
    // Most manifests have no such key, and then nothing is parsed.
    guard let manifest, manifest.range(of: Data(#""viewportFit""#.utf8)) != nil else { return false }
    return (try? JSONDecoder().decode(Manifest.self, from: manifest))?.viewportFit == "cover"
  }
}
