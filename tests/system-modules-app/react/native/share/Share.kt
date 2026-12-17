package bakenative.app.share

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.os.Handler
import android.os.Looper
import com.bakenative.generated.ShareAction
import com.bakenative.generated.ShareContent
import com.bakenative.generated.ShareOutcome
import com.bakenative.generated.ShareSpec
import com.bakenative.modules.BakeNativeModuleError
import java.net.URI
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

// Share on Android: the system share sheet. Spec: Share.native.ts next to this file. Copied into
// the app by `bake add share` (registry/modules/share); the app owns it.

/**
 * `native.Share.share({ title?, text?, url? })`: the system share sheet,
 * `Intent.createChooser` over an `ACTION_SEND` of plain text. The chooser does not tell the app
 * whether the user completed sharing, so the promise resolves `{ action: "shared" }` once the
 * sheet is shown (the contract's rule for such hosts, guides/system-modules).
 *
 * `context`: the view's context (an Activity, or a wrapper of one); [start] and [post] are
 * replaced in tests.
 */
class ShareModule(
    private val context: Context,
    private val start: (Context, Intent) -> Unit = { c, i -> c.startActivity(i) },
    private val post: (Runnable) -> Unit = {
        if (Looper.myLooper() == Looper.getMainLooper()) it.run() else main.post(it)
    },
) : ShareSpec() {
    /** Called on a background thread: the sheet opens on the main thread. */
    override suspend fun share(data: ShareContent): ShareOutcome {
        data.url?.takeIf { it.isNotEmpty() }?.let { validateAbsoluteUrl(it) }
        val intent = chooser(data) ?: throw BakeNativeModuleError("E_ARGUMENT", "nothing to share (give text or url)")
        return suspendCoroutine { done ->
            post(Runnable {
                val activity = context.activity()
                try {
                    if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    start(activity ?: context, intent)
                    done.resume(ShareOutcome(ShareAction.SHARED))
                } catch (e: ActivityNotFoundException) {
                    done.resumeWithException(BakeNativeModuleError("E_UNAVAILABLE", "no app can share text"))
                } catch (e: RuntimeException) {
                    done.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "the share sheet did not open"))
                }
            })
        }
    }

    companion object {
        private val main by lazy { Handler(Looper.getMainLooper()) }

        fun validateAbsoluteUrl(raw: String) {
            val uri = try {
                URI(raw)
            } catch (_: Exception) {
                throw BakeNativeModuleError("E_ARGUMENT", "Share.share: \"$raw\" is not an absolute URL")
            }
            val scheme = uri.scheme?.lowercase()
            if (scheme.isNullOrEmpty()) {
                throw BakeNativeModuleError("E_ARGUMENT", "Share.share: \"$raw\" is not an absolute URL")
            }
            if ((scheme == "http" || scheme == "https") && uri.host.isNullOrEmpty()) {
                throw BakeNativeModuleError("E_ARGUMENT", "Share.share: \"$raw\" is not an absolute URL")
            }
        }

        /** The text an `ACTION_SEND` carries: the text and the URL, one per line. */
        fun sharedText(data: ShareContent): String? =
            listOfNotNull(data.text?.takeIf { it.isNotEmpty() }, data.url?.takeIf { it.isNotEmpty() })
                .joinToString("\n").takeIf { it.isNotEmpty() }

        /** The chooser for [data] (null when there is nothing to share). */
        fun chooser(data: ShareContent): Intent? {
            val text = sharedText(data) ?: return null
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
                data.title?.let { putExtra(Intent.EXTRA_SUBJECT, it); putExtra(Intent.EXTRA_TITLE, it) }
            }
            return Intent.createChooser(send, data.title)
        }

        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> baseContext?.activity()
            else -> null
        }
    }
}
