// swift-tools-version: 6.0
import Foundation
import PackageDescription

// BakeNative Apple SwiftPM package (Signal Engine).
//
// Build Hermes first (native/hermes/artifacts: hermesvm.xcframework or static/*/libhermes.a):  pnpm hermes
// Then the Rust core (native/rust/artifacts/BakeNativeRust.xcframework): tools/build-rust-apple.sh
//
// Product:
//   BakeNativeKit  iOS UIKit host (`BakeNativeRootView`, `BakeCollectionList`, `BakeNativeCustomViewRegistry`)
let packageDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let hasStaticHermes = FileManager.default.fileExists(
  atPath: packageDir.appendingPathComponent("native/hermes/artifacts/static/iphoneos/libhermes.a").path
)

var targets: [Target] = [
  .binaryTarget(name: "BakeNativeRust", path: "native/rust/artifacts/BakeNativeRust.xcframework"),
  .target(name: "CBakeNativeRust", path: "native/rust/apple/Sources/CBakeNativeRust"),
]
var kitDeps: [Target.Dependency] = ["CBakeNativeRust", "BakeNativeRust"]
if !hasStaticHermes {
  targets.insert(.binaryTarget(name: "hermesvm", path: "native/hermes/artifacts/hermesvm.xcframework"), at: 0)
  kitDeps.append("hermesvm")
}
targets.append(contentsOf: [
  .target(
    name: "BakeNativeKit",
    dependencies: kitDeps,
    path: "native/uikit/Sources",
    linkerSettings: [
      .linkedLibrary("c++"),
      // Apps without FormatJS leave the JSI install hook undefined.
      .unsafeFlags(["-Xlinker", "-U", "-Xlinker", "_bake_app_install_intl"]),
    ]
  ),
  // A module of the registry, for its test only: apps get its source with `bake add`.
  .target(
    name: "EnrichedMarkdownModule",
    dependencies: ["BakeNativeKit"],
    path: "registry/modules/enriched-markdown",
    sources: ["EnrichedMarkdown.swift"]
  ),
  .testTarget(
    name: "BakeNativeKitTests",
    dependencies: ["BakeNativeKit", "EnrichedMarkdownModule"],
    path: "native/uikit-tests"
  ),
])

let package = Package(
  name: "BakeNative",
  platforms: [.macOS(.v14), .iOS(.v16)],
  products: [
    .library(name: "BakeNativeKit", targets: ["BakeNativeKit"]),
  ],
  targets: targets,
  cxxLanguageStandard: .cxx17
)
