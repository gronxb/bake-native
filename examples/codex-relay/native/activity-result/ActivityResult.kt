// ActivityResult on Android: system media/document pickers, camera capture intents, Custom Tabs
// browser intents and OAuth session handling. Spec: ActivityResult.native.ts next to this file.
// Copied into the app by `bake add activity-result` (registry/modules/activity-result); the app owns it.
package bakenative.app.activityresult

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import com.bakenative.BakeFileAddress
import com.bakenative.generated.ActivityResultSpec
import com.bakenative.generated.AuthSessionResult
import com.bakenative.generated.BrowserOptions
import com.bakenative.generated.BrowserResult
import com.bakenative.generated.CameraCaptureOptions
import com.bakenative.generated.CameraPosition
import com.bakenative.generated.CaptureKind
import com.bakenative.generated.DocumentPickerOptions
import com.bakenative.generated.DocumentPickerResult
import com.bakenative.generated.MediaKind
import com.bakenative.generated.MediaPickerOptions
import com.bakenative.generated.PickedAsset
import com.bakenative.generated.PickedDocument
import com.bakenative.generated.PickerResult
import com.bakenative.modules.BakeNativeModuleError
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/**
 * `native.ActivityResult` on Android.
 *
 * Launches standard Android intents (`ACTION_PICK_IMAGES` / `ACTION_OPEN_DOCUMENT` /
 * `ACTION_IMAGE_CAPTURE` / `ACTION_VIDEO_CAPTURE` / Custom Tabs `ACTION_VIEW`). Forward the host
 * Activity's `onActivityResult` to [onActivityResult] (and OAuth redirects from `onNewIntent` to
 * [onAuthRedirect]), or inject a custom [launcher] backed by `ActivityResultRegistry`.
 */
class ActivityResultModule(
    private val context: Context,
    private val launcher: (suspend (Intent) -> Pair<Int, Intent?>)? = null,
    private val runOnMain: ((() -> Unit) -> Unit)? = null,
) : ActivityResultSpec() {

    private fun postMain(task: () -> Unit) {
        val custom = runOnMain
        if (custom != null) {
            custom(task)
            return
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task()
        } else {
            main.post(task)
        }
    }

    override suspend fun pickMedia(options: MediaPickerOptions?): PickerResult {
        validateMediaOptions(options)
        val intent = mediaPickerIntent(options)
        val (resultCode, data) = launchForResult(intent, "media picker")
        if (resultCode != Activity.RESULT_OK || data == null) {
            return PickerResult(canceled = true, assets = emptyList())
        }
        val uris = extractUris(data)
        val limit = options?.selectionLimit?.toInt()
        val selected = if (limit != null) uris.take(limit) else uris
        return PickerResult(canceled = false, assets = selected.map { inspectAsset(it) })
    }

    override suspend fun captureMedia(options: CameraCaptureOptions?): PickerResult {
        validateQuality(options?.quality, "ActivityResult.captureMedia")
        val kind = options?.kind ?: CaptureKind.PHOTO
        val action = if (kind == CaptureKind.VIDEO) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE
        val intent = Intent(action)
        when (options?.camera) {
            CameraPosition.FRONT -> {
                intent.putExtra("android.intent.extras.CAMERA_FACING", 1)
                intent.putExtra("android.intent.extras.LENS_FACING_FRONT", 1)
                intent.putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
            }
            CameraPosition.BACK -> {
                intent.putExtra("android.intent.extras.CAMERA_FACING", 0)
                intent.putExtra("android.intent.extras.LENS_FACING_BACK", 1)
                intent.putExtra("android.intent.extra.USE_FRONT_CAMERA", false)
            }
            null -> {}
        }
        val (resultCode, data) = launchForResult(intent, "camera")
        if (resultCode != Activity.RESULT_OK || data == null) {
            return PickerResult(canceled = true, assets = emptyList())
        }
        val uris = extractUris(data)
        return PickerResult(canceled = uris.isEmpty(), assets = uris.map { inspectAsset(it) })
    }

    override suspend fun pickDocument(options: DocumentPickerOptions?): DocumentPickerResult {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            val mimes = options?.mimeTypes?.filter { it.isNotBlank() }.orEmpty()
            type = if (mimes.size == 1) mimes.first() else MIME_ANY
            if (mimes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            }
            if (options?.multiple == true) {
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }
        val (resultCode, data) = launchForResult(intent, "document picker")
        if (resultCode != Activity.RESULT_OK || data == null) {
            return DocumentPickerResult(canceled = true, assets = emptyList())
        }
        val copy = options?.copyToCache == true
        val docs = extractUris(data).map { inspectDocument(it, copy) }
        return DocumentPickerResult(canceled = false, assets = docs)
    }

    override suspend fun openBrowser(url: String, options: BrowserOptions?): BrowserResult {
        val parsed = validateHttpUri(url, "ActivityResult.openBrowser")
        val intent = customTabIntent(parsed, options)
        return startViewIntent(intent, url)
    }

    override suspend fun openAuthSession(url: String, redirectUrl: String): AuthSessionResult {
        val parsed = validateHttpUri(url, "ActivityResult.openAuthSession")
        validateRedirectUrl(redirectUrl, "ActivityResult.openAuthSession")
        val intent = customTabIntent(parsed, null)
        return suspendCoroutine { done ->
            val previous = pendingAuth
            pendingAuth = PendingAuth(redirectUrl, done)
            previous?.cont?.resume(AuthSessionResult.Dismissed)
            postMain {
                val activity = context.activity()
                try {
                    if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    (activity ?: context).startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    val p = pendingAuth
                    pendingAuth = null
                    p?.cont?.resume(AuthSessionResult.Cancel)
                } catch (e: RuntimeException) {
                    val p = pendingAuth
                    pendingAuth = null
                    p?.cont?.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "could not open auth session"))
                }
            }
        }
    }

    private suspend fun startViewIntent(intent: Intent, what: String): BrowserResult =
        suspendCoroutine { done ->
            postMain {
                val activity = context.activity()
                try {
                    if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    (activity ?: context).startActivity(intent)
                    done.resume(BrowserResult.Opened)
                } catch (_: ActivityNotFoundException) {
                    done.resume(BrowserResult.Cancel)
                } catch (e: RuntimeException) {
                    done.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "could not open $what"))
                }
            }
        }

    private suspend fun launchForResult(intent: Intent, what: String): Pair<Int, Intent?> {
        val custom = launcher
        if (custom != null) return custom(intent)
        val activity = context.activity()
            ?: throw BakeNativeModuleError("E_UNAVAILABLE", "ActivityResult: no Activity available to open $what")
        val code = nextRequestCode.getAndIncrement()
        return suspendCoroutine { cont ->
            pendingResults[code] = cont
            postMain {
                try {
                    @Suppress("DEPRECATION")
                    activity.startActivityForResult(intent, code)
                } catch (_: ActivityNotFoundException) {
                    pendingResults.remove(code)?.resumeWithException(
                        BakeNativeModuleError("E_UNAVAILABLE", "no app available to handle $what")
                    )
                } catch (e: RuntimeException) {
                    pendingResults.remove(code)?.resumeWithException(
                        BakeNativeModuleError("E_FAILED", e.message ?: "could not open $what")
                    )
                }
            }
        }
    }

    private fun mediaPickerIntent(options: MediaPickerOptions?): Intent {
        val kind = options?.kind ?: MediaKind.ALL
        val multiple = options?.multiple == true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                when (kind) {
                    MediaKind.IMAGES -> type = MIME_IMAGES
                    MediaKind.VIDEOS -> type = MIME_VIDEOS
                    MediaKind.ALL -> type = MIME_ANY
                }
                if (multiple) {
                    val max = options?.selectionLimit?.toInt()?.takeIf { it > 1 }
                        ?: MediaStore.getPickImagesMaxLimit()
                    putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, max)
                }
            }
        }
        return Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            when (kind) {
                MediaKind.IMAGES -> type = MIME_IMAGES
                MediaKind.VIDEOS -> type = MIME_VIDEOS
                MediaKind.ALL -> {
                    type = MIME_ANY
                    putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(MIME_IMAGES, MIME_VIDEOS))
                }
            }
            if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
    }

    private fun inspectAsset(uri: Uri): PickedAsset {
        val (name, size) = queryDisplayMeta(uri)
        val mime = context.contentResolver.getType(uri)
        return PickedAsset(
            uri = uri.toString(),
            name = name,
            mimeType = mime,
            width = null,
            height = null,
            size = size,
            duration = null,
        )
    }

    private fun inspectDocument(uri: Uri, copyToCache: Boolean): PickedDocument {
        val (displayName, size) = queryDisplayMeta(uri)
        val name = displayName ?: uri.lastPathSegment ?: "document"
        val mime = context.contentResolver.getType(uri)
        var outUri = uri.toString()
        var outSize = size
        if (copyToCache) {
            try {
                val dir = File(context.cacheDir, "bakenative-documents").apply { mkdirs() }
                val safeName = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
                val dest = File(dir, "${UUID.randomUUID()}-$safeName")
                val input = context.contentResolver.openInputStream(uri)
                    ?: throw BakeNativeModuleError("E_FAILED", "ActivityResult.pickDocument: could not open $uri")
                input.use { src ->
                    dest.outputStream().use { output -> src.copyTo(output) }
                }
                outUri = BakeFileAddress.addressOrPath(dest.absolutePath)
                outSize = dest.length()
            } catch (e: BakeNativeModuleError) {
                throw e
            } catch (e: Exception) {
                throw BakeNativeModuleError("E_FAILED", "ActivityResult.pickDocument: could not copy document (${e.message ?: e})")
            }
        }
        return PickedDocument(uri = outUri, name = name, mimeType = mime, size = outSize)
    }

    private fun queryDisplayMeta(uri: Uri): Pair<String?, Long?> {
        var name: String? = null
        var size: Long? = null
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) name = cursor.getString(nameIdx)
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) size = cursor.getLong(sizeIdx)
                }
            }
        } catch (_: RuntimeException) {
            // Fall back to URI metadata when provider does not support OpenableColumns.
        }
        return Pair(name, size)
    }

    private data class PendingAuth(
        val redirectPrefix: String,
        val cont: Continuation<AuthSessionResult>,
    )

    companion object {
        private const val MIME_ANY = "*\u002f*"
        private const val MIME_IMAGES = "image\u002f*"
        private const val MIME_VIDEOS = "video\u002f*"
        private val main by lazy { Handler(Looper.getMainLooper()) }
        private val nextRequestCode = AtomicInteger(9200)
        private val pendingResults = ConcurrentHashMap<Int, Continuation<Pair<Int, Intent?>>>()
        @Volatile private var pendingAuth: PendingAuth? = null

        /** Forward from the host Activity's `onActivityResult` to settle picker calls. */
        @JvmStatic
        fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
            val cont = pendingResults.remove(requestCode) ?: return false
            cont.resume(Pair(resultCode, data))
            return true
        }

        /** Forward from the host Activity's `onNewIntent` to settle an active `openAuthSession`. */
        @JvmStatic
        fun onAuthRedirect(url: String?): Boolean {
            val active = pendingAuth ?: return false
            if (url == null || !url.startsWith(active.redirectPrefix)) return false
            pendingAuth = null
            active.cont.resume(AuthSessionResult.Success(url = url))
            return true
        }

        /** Forward from the host Activity's `onResume` when returning without a redirect URL. */
        @JvmStatic
        fun onAuthDismissed() {
            val active = pendingAuth ?: return
            pendingAuth = null
            active.cont.resume(AuthSessionResult.Dismissed)
        }

        private fun customTabIntent(uri: Uri, options: BrowserOptions?): Intent {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
                // Standard Chrome Custom Tabs session extras (works without extra AndroidX artifacts).
                val extras = Bundle().apply {
                    putBinder("android.support.customtabs.extra.SESSION", null)
                }
                putExtras(extras)
                options?.toolbarColor?.let { raw ->
                    try {
                        putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", Color.parseColor(raw))
                    } catch (_: IllegalArgumentException) {
                        // Ignore malformed color strings.
                    }
                }
            }
            return intent
        }

        private val SCHEME_RE = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:")
        private val BLOCKED_REDIRECT_SCHEMES = setOf("javascript", "data", "blob", "about")

        private fun validateMediaOptions(options: MediaPickerOptions?) {
            val limit = options?.selectionLimit
            if (limit != null && limit < 1L) {
                throw BakeNativeModuleError("E_ARGUMENT", "ActivityResult.pickMedia: selectionLimit must be >= 1")
            }
            validateQuality(options?.quality, "ActivityResult.pickMedia")
        }

        private fun validateQuality(quality: Double?, where: String) {
            if (quality != null && (!quality.isFinite() || quality < 0.0 || quality > 1.0)) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: quality must be between 0 and 1")
            }
        }

        private fun validateHttpUri(raw: String, where: String): Uri {
            if (raw.any { it.isWhitespace() } ||
                (!raw.startsWith("http://", ignoreCase = true) && !raw.startsWith("https://", ignoreCase = true))
            ) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: \"$raw\" must be an http:// or https:// URL")
            }
            val uri = Uri.parse(raw)
            val scheme = uri.scheme?.lowercase()
            if ((scheme != "http" && scheme != "https") || uri.host.isNullOrBlank()) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: \"$raw\" must be an http:// or https:// URL")
            }
            return uri
        }

        private fun validateRedirectUrl(raw: String, where: String): Uri {
            if (raw.any { it.isWhitespace() } || !SCHEME_RE.containsMatchIn(raw)) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: invalid redirectUrl \"$raw\"")
            }
            val scheme = raw.substringBefore(':').lowercase()
            if (scheme in BLOCKED_REDIRECT_SCHEMES) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: disallowed redirectUrl scheme \"$scheme:\"")
            }
            val uri = Uri.parse(raw)
            if (uri.scheme.isNullOrBlank()) {
                throw BakeNativeModuleError("E_ARGUMENT", "$where: invalid redirectUrl \"$raw\"")
            }
            return uri
        }

        private fun extractUris(data: Intent): List<Uri> {
            val out = mutableListOf<Uri>()
            val clip = data.clipData
            if (clip != null && clip.itemCount > 0) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { out.add(it) }
                }
            } else {
                data.data?.let { out.add(it) }
            }
            return out
        }

        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> baseContext.activity()
            else -> null
        }
    }
}
