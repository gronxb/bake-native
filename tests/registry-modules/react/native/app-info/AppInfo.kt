// AppInfo on Android: PackageManager, Build and Settings.Global. Spec: AppInfo.native.ts next to
// this file. Copied into the app by `bake add app-info` (registry/modules/app-info); the app owns
// it. The next bake build registers it (.bake/native/android, generated).
//
// The constants are read once, when the module is created with the view, and returned on the JS
// thread. Settings.Global.DEVICE_NAME (Android 7.1+) is the name the user gave the device in
// Settings > About; it needs no permission. Older or customized systems fall back to Build.MODEL.
package bakenative.app.appinfo

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import com.bakenative.generated.AppInfoSpec

/**
 * `native.AppInfo`. `context`: the view's context, read once here. `values`: what to report instead
 * (tests pass their own and no context).
 */
class AppInfoModule(context: Context?, values: Values? = null) : AppInfoSpec() {
    private val values: Values = values ?: Values.of(requireNotNull(context) { "AppInfoModule needs a context or values" })

    /** The values the module reports. */
    data class Values(
        val appVersion: String?,
        val buildNumber: String?,
        val bundleId: String?,
        val deviceModel: String?,
        val deviceName: String?,
        val osName: String,
        val osVersion: String,
        val androidApiLevel: Int,
    ) {
        companion object {
            /** This app and device: the package's versionName / versionCode, Build, Settings.Global. */
            fun of(context: Context): Values {
                val pkg = context.packageName
                val info = try {
                    @Suppress("DEPRECATION")
                    context.packageManager.getPackageInfo(pkg, 0)
                } catch (e: PackageManager.NameNotFoundException) {
                    null
                }
                val name = try {
                    Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
                } catch (e: RuntimeException) {
                    null
                }
                return Values(
                    appVersion = info?.versionName,
                    buildNumber = info?.longVersionCode?.toString(),
                    bundleId = pkg,
                    deviceModel = Build.MODEL?.takeIf { it.isNotEmpty() },
                    deviceName = name?.takeIf { it.isNotBlank() } ?: Build.MODEL?.takeIf { it.isNotEmpty() },
                    osName = "Android",
                    osVersion = Build.VERSION.RELEASE ?: "",
                    androidApiLevel = Build.VERSION.SDK_INT,
                )
            }
        }
    }

    override val appVersion get() = values.appVersion
    override val buildNumber get() = values.buildNumber
    override val bundleId get() = values.bundleId
    override val deviceModel get() = values.deviceModel
    override val deviceName get() = values.deviceName
    override val osName get() = values.osName
    override val osVersion get() = values.osVersion
    override val androidApiLevel get() = values.androidApiLevel.toDouble()
}
