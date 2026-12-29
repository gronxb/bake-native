// AppInfo on iOS and macOS: the main bundle's Info.plist, sysctl and ProcessInfo. Spec:
// AppInfo.native.ts next to this file; bake build generates AppInfoSpec. Copied into the app by
// `bake add app-info` (registry/modules/app-info); the app owns it.
//
// The constants are read on the JS thread when the module is installed, so nothing here calls
// UIKit or AppKit (UIDevice is main-actor only).
//
// iOS device name: since iOS 16 UIDevice.name is the generic name (`iPhone`, `iPad`) unless the
// app has Apple's com.apple.developer.device-information.user-assigned-device-name entitlement.
// This module returns the generic name. An app with the entitlement can read UIDevice.current.name
// on the main thread in its own copy and return it from `deviceName`.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
#if os(macOS)
import SystemConfiguration
#endif

/// `native.AppInfo`: constants read once, when the module is created.
public final class AppInfoModule: AppInfoSpec {
  /// The values the module reports (tests pass their own).
  public struct Values: Sendable, Equatable {
    public var appVersion, buildNumber, bundleId, deviceModel, deviceName: String?
    public var osName, osVersion: String
    public init(appVersion: String?, buildNumber: String?, bundleId: String?, deviceModel: String?,
                deviceName: String?, osName: String, osVersion: String) {
      self.appVersion = appVersion
      self.buildNumber = buildNumber
      self.bundleId = bundleId
      self.deviceModel = deviceModel
      self.deviceName = deviceName
      self.osName = osName
      self.osVersion = osVersion
    }

    /// What this process reports: `bundle`'s Info.plist and the system's model, name and version.
    public static func current(bundle: Bundle = .main, environment: [String: String] = ProcessInfo.processInfo.environment) -> Values {
      let info = bundle.infoDictionary ?? [:]
      let model = AppInfoModule.model(environment: environment)
      let v = ProcessInfo.processInfo.operatingSystemVersion
      #if os(macOS)
      let osName = "macOS"
      let name = SCDynamicStoreCopyComputerName(nil, nil) as String?
      #else
      let osName = model?.hasPrefix("iPad") == true ? "iPadOS" : "iOS"
      let name = AppInfoModule.genericName(model: model)
      #endif
      return Values(
        appVersion: info["CFBundleShortVersionString"] as? String,
        buildNumber: info["CFBundleVersion"] as? String,
        bundleId: bundle.bundleIdentifier,
        deviceModel: model,
        deviceName: name,
        osName: osName,
        osVersion: AppInfoModule.version(major: v.majorVersion, minor: v.minorVersion, patch: v.patchVersion))
    }
  }

  private let values: Values

  public init(values: Values = .current()) { self.values = values }

  public var appVersion: String? { values.appVersion }
  public var buildNumber: String? { values.buildNumber }
  public var bundleId: String? { values.bundleId }
  public var deviceModel: String? { values.deviceModel }
  public var deviceName: String? { values.deviceName }
  public var osName: String { values.osName }
  public var osVersion: String { values.osVersion }
  public var androidApiLevel: Double? { nil }

  /// `18.2`, `15.1.1`: the patch only when it is not 0, as Settings shows it.
  static func version(major: Int, minor: Int, patch: Int) -> String {
    patch == 0 ? "\(major).\(minor)" : "\(major).\(minor).\(patch)"
  }

  /// The hardware model (`iPhone17,1`, `Mac15,3`). A simulator reports the model it simulates.
  static func model(environment: [String: String]) -> String? {
    if let simulated = environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty { return simulated }
    #if os(macOS)
    return sysctlString("hw.model")
    #else
    return sysctlString("hw.machine")
    #endif
  }

  /// The name UIKit gives without the user-assigned-device-name entitlement.
  static func genericName(model: String?) -> String? {
    guard let model else { return nil }
    for name in ["iPhone", "iPad", "iPod"] where model.hasPrefix(name) { return name == "iPod" ? "iPod touch" : name }
    return nil
  }

  private static func sysctlString(_ name: String) -> String? {
    var size = 0
    guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return nil }
    var bytes = [UInt8](repeating: 0, count: size)
    guard sysctlbyname(name, &bytes, &size, nil, 0) == 0 else { return nil }
    let s = String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    return s.isEmpty ? nil : s
  }
}
