// Linking on Android: ACTION_VIEW intents. Spec: Linking.native.ts next to this file. Copied into
// the app by `bake add linking` (registry/modules/linking); the app owns it.
//
// - openURL / canOpenURL: an ACTION_VIEW intent for the URL, started from the view's Activity.
//   canOpenURL sees only the apps Android 11+ package visibility shows: the app's manifest lists
//   the schemes it asks about in <queries> (bake create's template has http, https, mailto, tel,
//   sms and geo).
// - getInitialURL / getInitialURLSync: the data of the ACTION_VIEW intent that started the
//   Activity, read when the module is created (with the view), so it stays the launch URL.
// - openSettings / openNotificationSettings: the app's details screen
//   (ACTION_APPLICATION_DETAILS_SETTINGS, package:<id>) and its notification settings
//   (ACTION_APP_NOTIFICATION_SETTINGS with EXTRA_APP_PACKAGE).
// - URLs received while running: the Activity's onNewIntent sends them to JS as the host event
//   `url` (`bakeNativeView.send("url", …)`, bake create's MainActivity), as on the other hosts.
package bakenative.app.linking

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.bakenative.generated.LinkingSpec
import com.bakenative.modules.BakeNativeModuleError
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/** `native.Linking`. `context`: the view's context (an Activity, or a wrapper of one). */
class LinkingModule(private val context: Context) : LinkingSpec() {
    private val initial: String? = launchURL(context.activity()?.intent)

    override suspend fun openURL(url: String) = start(viewIntent(url), url)

    override suspend fun openSettings() = start(settingsIntent(context.packageName, notifications = false), "the app's settings")

    override suspend fun openNotificationSettings() = start(settingsIntent(context.packageName, notifications = true), "the app's notification settings")

    /** Starts `intent` from the view's Activity, on the main thread. */
    private suspend fun start(intent: Intent, what: String) {
        suspendCoroutine { done ->
            main.post {
                val activity = context.activity()
                try {
                    if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    (activity ?: context).startActivity(intent)
                    done.resume(Unit)
                } catch (e: ActivityNotFoundException) {
                    done.resumeWithException(BakeNativeModuleError("E_UNAVAILABLE", "no app opens $what"))
                } catch (e: RuntimeException) {
                    done.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "could not open $what"))
                }
            }
        }
    }

    override suspend fun canOpenURL(url: String): Boolean {
        val intent = try { viewIntent(url) } catch (e: BakeNativeModuleError) { return false }
        return context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).isNotEmpty()
    }

    override suspend fun getInitialURL(): String? = initial

    override fun getInitialURLSync(): String? = initial

    companion object {
        private val main by lazy { Handler(Looper.getMainLooper()) }

        /** Schemes that are script, inline content or a file, not another app. */
        private val BLOCKED = setOf("javascript", "data", "blob", "about", "file")

        /** Validates `url` as an absolute URL with a permitted scheme, returning its lowercased scheme. */
        fun validateURL(url: String): String {
            if (url.any { it.code <= 0x1F || it.code == 0x7F || it.isWhitespace() }) {
                throw BakeNativeModuleError("E_ARGUMENT", "\"$url\" contains whitespace or control characters")
            }
            val scheme = Regex("^([A-Za-z][A-Za-z0-9+.-]*):").find(url)?.groupValues?.get(1)?.lowercase()
                ?: throw BakeNativeModuleError("E_ARGUMENT", "\"$url\" is not an absolute URL (it needs a scheme, e.g. https:, mailto:, tel:)")
            if (scheme in BLOCKED) throw BakeNativeModuleError("E_ARGUMENT", "$scheme: URLs cannot be opened")
            return scheme
        }

        /** The ACTION_VIEW intent for `url`; E_ARGUMENT for a URL that is not absolute or is refused. */
        fun viewIntent(url: String): Intent {
            validateURL(url)
            return Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
        }

        /** The Settings action for the app's settings or its notification settings. */
        fun settingsAction(notifications: Boolean): String =
            if (notifications) Settings.ACTION_APP_NOTIFICATION_SETTINGS else Settings.ACTION_APPLICATION_DETAILS_SETTINGS

        /** Flags for `settingsIntent`: start Settings in its own task so it never stacks over the app's Activity task. */
        fun settingsIntentFlags(): Int = Intent.FLAG_ACTIVITY_NEW_TASK

        /** The intent that opens `packageName`'s settings (or its notification settings). */
        fun settingsIntent(packageName: String, notifications: Boolean): Intent {
            val intent = Intent(settingsAction(notifications))
            if (notifications) intent.putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            else intent.data = Uri.fromParts("package", packageName, null)
            intent.addFlags(settingsIntentFlags())
            return intent
        }

        /** The URL of an ACTION_VIEW intent (a deep link), or null. */
        fun launchURL(intent: Intent?): String? = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.dataString

        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> {
                val base = baseContext
                if (base == null || base === this) null else base.activity()
            }
            else -> null
        }
    }
}
