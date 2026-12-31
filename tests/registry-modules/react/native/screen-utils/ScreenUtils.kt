// ScreenUtils on Android: View.keepScreenOn, the window flag FLAG_SECURE,
// WindowManager.LayoutParams.screenBrightness, Activity.requestedOrientation, and
// OrientationEventListener. Spec: ScreenUtils.native.ts next to this file. Copied into the app
// by `bake add screen-utils` (registry/modules/screen-utils); the app owns it.
package bakenative.app.screenutils

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.OrientationEventListener
import android.view.Surface
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import com.bakenative.generated.OrientationLock
import com.bakenative.generated.ScreenOrientation
import com.bakenative.generated.ScreenUtilsSpec
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/** `native.ScreenUtils`. `context`: the view's context (an Activity or wrapper of one). */
class ScreenUtilsModule(
    private val context: Context,
    private val runOnMain: ((() -> Unit) -> Unit)? = null,
) : ScreenUtilsSpec() {

    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

    private fun postMain(task: () -> Unit) {
        val custom = runOnMain
        if (custom != null) {
            custom(task)
            return
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task()
        } else {
            mainHandler.post(task)
        }
    }

    private suspend fun <T> onMain(block: () -> T): T = suspendCoroutine { cont ->
        postMain {
            try {
                cont.resume(block())
            } catch (e: BakeNativeModuleError) {
                cont.resumeWithException(e)
            } catch (e: RuntimeException) {
                cont.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "ScreenUtils operation failed"))
            }
        }
    }

    /**
     * An empty view in the window that asks for the screen to stay on. Android keeps it on while any
     * view asks, so each root has its own, and the host app's window flag is never touched.
     */
    private var awakeView: View? = null

    /** How often a screen with this module closed. Written on the main thread. */
    @Volatile private var closes = 0

    override suspend fun setKeepAwake(enabled: Boolean) {
        val began = closes
        onMain {
            // A call that comes late may neither keep the screen on nor turn off what is on since.
            if (closes != began) {
                throw BakeNativeModuleError("E_FAILED", "ScreenUtils.setKeepAwake: the screen closed before it ran")
            }
            val activity = requireActivity()
            if (enabled) stayAwake(activity) else letSleep()
        }
    }

    private fun stayAwake(activity: Activity) {
        if (awakeView != null) return
        awakeView = View(activity).apply {
            keepScreenOn = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            (activity.window.decorView as ViewGroup).addView(this, ViewGroup.LayoutParams(0, 0))
        }
    }

    private fun letSleep() {
        val view = awakeView ?: return
        awakeView = null
        view.keepScreenOn = false
        // Later: a root also closes while its window detaches its views, and none may leave during that.
        mainHandler.post { (view.parent as? ViewGroup)?.removeView(view) }
    }

    /** The screen closed: takes back its keep-awake. */
    override fun releaseResources() {
        closes += 1
        letSleep()
    }

    override suspend fun getBrightness(): Double = onMain {
        val winValue = context.activity()?.window?.attributes?.screenBrightness ?: -1f
        if (winValue in 0f..1f) {
            winValue.toDouble()
        } else {
            val sys = try {
                Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
            } catch (_: RuntimeException) {
                128
            }
            (sys.coerceIn(0, 255) / 255.0)
        }
    }

    override suspend fun setBrightness(value: Double) {
        if (!value.isFinite() || value < 0.0 || value > 1.0) {
            throw BakeNativeModuleError("E_ARGUMENT", "ScreenUtils.setBrightness: value must be finite and in [0, 1]")
        }
        onMain {
            val window = requireActivity().window
            val attrs = window.attributes
            attrs.screenBrightness = value.toFloat()
            window.attributes = attrs
        }
    }

    override suspend fun getOrientation(): ScreenOrientation = onMain {
        readOrientation()
    }

    override suspend fun lockOrientation(lock: OrientationLock) = onMain {
        val activity = requireActivity()
        activity.requestedOrientation = when (lock) {
            OrientationLock.DEFAULT -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            OrientationLock.ALL -> ActivityInfo.SCREEN_ORIENTATION_FULL_USER
            OrientationLock.PORTRAIT -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            OrientationLock.LANDSCAPE -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            OrientationLock.LANDSCAPE_LEFT -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            OrientationLock.LANDSCAPE_RIGHT -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
        }
    }

    override suspend fun unlockOrientation() = onMain {
        requireActivity().requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    override suspend fun preventScreenCapture(enabled: Boolean) = onMain {
        val window = requireActivity().window
        if (enabled) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    override fun onOrientationChange(emit: (ScreenOrientation) -> Unit): BakeNativeSubscription {
        var last = readOrientation()
        val listener = object : OrientationEventListener(context.applicationContext ?: context) {
            override fun onOrientationChanged(orientation: Int) {
                if (orientation == ORIENTATION_UNKNOWN) return
                val next = readOrientation()
                if (next != last) {
                    last = next
                    emit(next)
                }
            }
        }
        postMain {
            if (listener.canDetectOrientation()) listener.enable()
        }
        return BakeNativeSubscription {
            postMain { listener.disable() }
        }
    }

    private fun readOrientation(): ScreenOrientation {
        val rotation = try {
            @Suppress("DEPRECATION")
            context.activity()?.windowManager?.defaultDisplay?.rotation
        } catch (_: RuntimeException) {
            null
        }
        return when (rotation) {
            Surface.ROTATION_0 -> ScreenOrientation.PORTRAIT
            Surface.ROTATION_90 -> ScreenOrientation.LANDSCAPE_LEFT
            Surface.ROTATION_180 -> ScreenOrientation.PORTRAIT_UPSIDE_DOWN
            Surface.ROTATION_270 -> ScreenOrientation.LANDSCAPE_RIGHT
            else -> when (context.resources.configuration.orientation) {
                Configuration.ORIENTATION_PORTRAIT -> ScreenOrientation.PORTRAIT
                Configuration.ORIENTATION_LANDSCAPE -> ScreenOrientation.LANDSCAPE_LEFT
                else -> ScreenOrientation.UNKNOWN
            }
        }
    }

    private fun requireActivity(): Activity =
        context.activity() ?: throw BakeNativeModuleError("E_UNAVAILABLE", "ScreenUtils requires an active Activity")

    companion object {
        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> baseContext.activity()
            else -> null
        }
    }
}
