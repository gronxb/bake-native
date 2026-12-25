import Foundation
import PackagePlugin

/// From the repo root:
/// `swift package --package-path tools/build-hermes --allow-writing-to-package-directory --allow-writing-to-directory "$PWD" --allow-network-connections all build-hermes`
///
/// Builds, from a pinned Hermes commit, with CMake's default generator (Unix Makefiles, no ninja):
///   native/hermes/artifacts/hermesvm.xcframework           VM (one slice per --platforms entry), linked by the app as a binaryTarget
///   native/hermes/artifacts/include/{jsi,hermes}           JSI + Hermes headers for the C++ bridge
///   native/hermes/artifacts/bin/hermesc  host compiler the app runs to bake HBC
///   native/hermes/artifacts/static/<platform>/libhermes.a   (--static) the same VM as one static
///       archive (hermesvm_a + jsi + boost_context), linked into BakeNative.xcframework
///       (tools/build-xcframework)
///
/// Options: --sha <commit>  --platforms macosx,iphoneos,iphonesimulator (default macosx)
///          --archs "arm64;x86_64" (macosx only)  --macos 14.0 (keep equal to Package.swift)  --ios 16.0
///          --static  also produce static/<platform>/libhermes.a
@main
struct BuildHermes: CommandPlugin {
  static let pinnedSHA = "f7b0b8632a926720a777564d1264c027a95bb49f"
  static let knownPlatforms = ["macosx", "iphoneos", "iphonesimulator"]

  func performCommand(context: PluginContext, arguments: [String]) async throws {
    var args = ArgumentExtractor(arguments)
    let sha = args.extractOption(named: "sha").last ?? Self.pinnedSHA
    let archs = args.extractOption(named: "archs").last ?? "arm64"
    let macos = args.extractOption(named: "macos").last ?? "14.0"
    let ios = args.extractOption(named: "ios").last ?? "16.0"
    let buildStatic = args.extractFlag(named: "static") > 0
    let platforms = (args.extractOption(named: "platforms").last ?? "macosx")
      .split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
    for p in platforms where !Self.knownPlatforms.contains(p) {
      throw PluginError("unknown platform '\(p)' (allowed: \(Self.knownPlatforms.joined(separator: ", ")))")
    }

    // This plugin lives in <repo>/tools/build-hermes; everything is written relative to <repo>.
    let root = context.package.directoryURL.deletingLastPathComponent().deletingLastPathComponent()
    // vendor/ may be a symlink (git worktrees sharing one Hermes checkout + build trees); CMake
    // caches record the real path, so always hand CMake the resolved one.
    let vendor = root.appending(path: "vendor").resolvingSymlinksInPath()
    let src = vendor.appending(path: "hermes")
    let hostBuild = vendor.appending(path: "build/host")
    let out = root.appending(path: "native/hermes/artifacts")
    let jobs = "\(ProcessInfo.processInfo.activeProcessorCount)"
    let fm = FileManager.default

    // 1. Source at the pinned commit
    if !fm.fileExists(atPath: src.appending(path: ".git").path) {
      try run("git", ["init", "-q", src.path])
      try run("git", ["-C", src.path, "remote", "add", "origin", "https://github.com/facebook/hermes.git"])
    }
    // Intl's locales without their script, as on Android: an edit of the checkout that lasts only while the VMs are
    // built, because other worktrees may share it. Here for a build that was cut off; git refuses a new pin over it.
    let localeNames = root.appending(path: "tools/build-hermes/intl/hermes-apple.ts").path
    try run("node", [localeNames, "--restore", src.path])
    if (try? capture("git", ["-C", src.path, "rev-parse", "HEAD"])) != sha {
      try run("git", ["-C", src.path, "fetch", "-q", "--depth", "1", "origin", sha])
      try run("git", ["-C", src.path, "checkout", "-q", "--detach", "FETCH_HEAD"])
    }
    let pkg = try JSONSerialization.jsonObject(
      with: Data(contentsOf: src.appending(path: "npm/hermes-compiler/package.json"))) as! [String: Any]
    let version = pkg["version"] as! String
    print("==> Hermes \(sha) (\(version))")

    // 2. Host hermesc (also compiles Hermes' internal JS during the VM build)
    try run("cmake", ["-S", src.path, "-B", hostBuild.path,
                      "-DCMAKE_BUILD_TYPE=Release", "-DJSI_DIR=\(src.path)/API/jsi"])
    try run("cmake", ["--build", hostBuild.path, "--target", "hermesc", "-j", jobs])

    // 3. hermesvm.framework per platform, each in vendor/build/<platform> so rebuilds stay incremental.
    //    Simulator is arm64 only: Apple Silicon host, and x86_64 would double its build time.
    var frameworks: [URL] = []
    var archives: [(platform: String, archive: URL)] = []
    let built = Result<Void, Error> {
      try run("node", [localeNames, src.path])
      for platform in platforms {
        let (platformArchs, target) = platform == "macosx" ? (archs, macos) : ("arm64", ios)
        let build = vendor.appending(path: "build/\(platform)")
        frameworks.append(try buildFramework(
          platform: platform, archs: platformArchs, deploymentTarget: target, version: version,
          src: src, hostBuild: hostBuild, build: build, jobs: jobs))
        if buildStatic {
          archives.append((platform, try buildStaticArchive(platform: platform, build: build, jobs: jobs)))
        }
      }
    }
    try run("node", [localeNames, "--restore", src.path])  // also after a failed build
    try built.get()

    // 4. Assemble into artifacts.new/, then swap it in: the app package links native/hermes/artifacts/hermesvm.xcframework
    //    and may be building meanwhile, so Hermes/ is only replaced once everything is ready.
    let staging = root.appending(path: "native/hermes/artifacts.new")
    try? fm.removeItem(at: staging)
    try run("xcodebuild", ["-create-xcframework"]
      + frameworks.flatMap { ["-framework", $0.path] }
      + ["-output", staging.appending(path: "hermesvm.xcframework").path])
    let headers: [(String, String)] = [
      ("API/jsi/jsi", "include/jsi"),
      ("API/hermes", "include/hermes"),
      ("public/hermes/Public", "include/hermes/Public"),
    ]
    for (from, to) in headers {
      let dst = staging.appending(path: to)
      try fm.createDirectory(at: dst, withIntermediateDirectories: true)
      for name in try fm.contentsOfDirectory(atPath: src.appending(path: from).path) where name.hasSuffix(".h") {
        try fm.copyItem(at: src.appending(path: "\(from)/\(name)"), to: dst.appending(path: name))
      }
    }
    for (platform, archive) in archives {
      let dir = staging.appending(path: "static/\(platform)")
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      try fm.copyItem(at: archive, to: dir.appending(path: "libhermes.a"))
    }
    try swapIn(staging, at: out)
    let hermesc = root.appending(path: "native/hermes/artifacts/bin/hermesc")
    try? fm.removeItem(at: hermesc)
    try fm.createDirectory(at: hermesc.deletingLastPathComponent(), withIntermediateDirectories: true)
    try fm.copyItem(at: hostBuild.appending(path: "bin/hermesc"), to: hermesc)

    print("==> \(out.path)/hermesvm.xcframework (\(platforms.joined(separator: ", ")))")
    print("==> \(hermesc.path)")
    for (platform, _) in archives { print("==> \(out.path)/static/\(platform)/libhermes.a") }
    print("Next: pnpm devtool")
  }

  /// Configures and builds hermesvm.framework for one Apple platform; returns the framework's path.
  /// Flags from utils/build-apple-framework.sh, minus -ld_classic and the debugger.
  /// Hermes' CMakeLists sets CMAKE_OSX_SYSROOT from HERMES_APPLE_TARGET_PLATFORM before project(),
  /// so iphoneos/iphonesimulator pick their SDK (and -m*-version-min flag) without CMAKE_SYSTEM_NAME.
  func buildFramework(platform: String, archs: String, deploymentTarget: String, version: String,
                      src: URL, hostBuild: URL, build: URL, jobs: String) throws -> URL {
    print("==> hermesvm.framework for \(platform) (\(archs), min \(deploymentTarget)) in \(build.path)")
    let start = Date()
    try run("cmake", [
      "-S", src.path, "-B", build.path,
      "-DCMAKE_BUILD_TYPE=MinSizeRel",
      "-DHERMES_APPLE_TARGET_PLATFORM=\(platform)",
      "-DCMAKE_OSX_ARCHITECTURES=\(archs)",
      "-DCMAKE_OSX_DEPLOYMENT_TARGET=\(deploymentTarget)",
      "-DHERMES_BUILD_APPLE_FRAMEWORK=ON",
      "-DHERMES_BUILD_SHARED_JSI=OFF",
      "-DHERMES_ENABLE_DEBUGGER=OFF",
      "-DHERMES_ENABLE_INTL=ON",
      "-DHERMES_ENABLE_TEST_SUITE=OFF",
      "-DHERMES_ENABLE_LIBFUZZER=OFF",
      "-DHERMES_ENABLE_FUZZILLI=OFF",
      "-DIMPORT_HOST_COMPILERS=\(hostBuild.path)/ImportHostCompilers.cmake",
      "-DJSI_DIR=\(src.path)/API/jsi",
      "-DHERMES_RELEASE_VERSION=\(version)",
    ])
    try run("cmake", ["--build", build.path, "--target", "hermesvm", "-j", jobs])
    print("==> \(platform) done in \(Int(Date().timeIntervalSince(start)))s")
    return build.appending(path: "lib/hermesvm.framework")
  }

  /// The VM as one static archive, for linking Hermes into another framework (BakeNative.xcframework):
  /// hermesvm_a (every VM object library; the framework force-loads this same archive) plus what
  /// the framework gets from elsewhere in the tree: jsi (JSI's out-of-line definitions) and
  /// boost_context (fcontext asm). Same build tree and flags as the framework, so it is
  /// incremental and the two never disagree.
  func buildStaticArchive(platform: String, build: URL, jobs: String) throws -> URL {
    let start = Date()
    try run("cmake", ["--build", build.path, "--target", "hermesvm_a", "jsi", "boost_context", "-j", jobs])
    let parts = [
      "lib/libhermesvm_a.a",
      "jsi/libjsi.a",
      "external/boost/boost_1_86_0/libs/context/libboost_context.a",
    ].map { build.appending(path: $0) }
    for part in parts where !FileManager.default.fileExists(atPath: part.path) {
      throw PluginError("missing \(part.path) after building the static targets")
    }
    let out = build.appending(path: "lib/libhermes.a")
    try? FileManager.default.removeItem(at: out)
    try run("libtool", ["-static", "-no_warning_for_no_symbols", "-o", out.path] + parts.map(\.path))
    let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
    print("==> \(platform) libhermes.a (\(size / 1_000_000) MB) in \(Int(Date().timeIntervalSince(start)))s")
    return out
  }

  /// Replaces `dst` with `staged` using renames only, so `dst` is never missing for longer than
  /// two renames; the old copy is deleted afterwards.
  func swapIn(_ staged: URL, at dst: URL) throws {
    let fm = FileManager.default
    let old = dst.deletingLastPathComponent().appending(path: "\(dst.lastPathComponent).old-\(getpid())")
    let hadOld = fm.fileExists(atPath: dst.path)
    if hadOld { try fm.moveItem(at: dst, to: old) }
    try fm.moveItem(at: staged, to: dst)
    if hadOld { try fm.removeItem(at: old) }
  }

  /// Runs a tool from PATH (plus Homebrew), streaming its output.
  @discardableResult
  func run(_ tool: String, _ args: [String], capture: Bool = false) throws -> String {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    p.arguments = [tool] + args
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = (env["PATH"] ?? "/usr/bin:/bin") + ":/opt/homebrew/bin:/usr/local/bin"
    p.environment = env
    let pipe = Pipe()
    if capture { p.standardOutput = pipe }
    try p.run()
    p.waitUntilExit()
    guard p.terminationStatus == 0 else {
      throw PluginError("\(tool) \(args.joined(separator: " ")) failed (\(p.terminationStatus))")
    }
    guard capture else { return "" }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  func capture(_ tool: String, _ args: [String]) throws -> String {
    try run(tool, args, capture: true)
  }
}

struct PluginError: Error, CustomStringConvertible {
  let description: String
  init(_ d: String) { description = d }
}
