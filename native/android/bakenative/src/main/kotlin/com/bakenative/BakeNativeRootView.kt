package com.bakenative

import android.app.Activity
import android.app.Application
import android.app.Dialog
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toolbar
import androidx.activity.OnBackPressedDispatcherOwner
import androidx.annotation.MainThread
import androidx.core.view.OneShotPreDrawListener
import androidx.fragment.app.FragmentActivity
import com.bakenative.modules.BakeNativeModule
import com.bakenative.modules.BakeNativeSubscription
import com.bakenative.modules.installGeneratedModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.system.exitProcess

/**
 * BakeNative brownfield-first embeddable root View (`com.bakenative.BakeNativeRootView`).
 * Powered by the Signal Engine (`bake-core` + `bake-jsi` / Hermes) over direct JNI.
 * Any Android Activity, Fragment, or Compose `AndroidView` can host `BakeNativeRootView` with zero
 * global Application/Activity coupling.
 *
 * Cold-start pipeline:
 * 1. `loadBundle(bakedBytes, hbcBytes, wDp, hDp)` synchronously loads the `.baked` snapshot
 *    tree and commits the first native frame BEFORE Hermes starts (or auto-loads `app.css`
 *    when no `.baked` snapshot is present).
 * 2. After `firstDraw`, a `Choreographer` callback boots Hermes, evaluates `.hbc`, and
 *    adopts the existing baked `View`s with `viewsCreatedOnAdopt = 0`.
 */
data class BakeNativeMetrics(
    val bakedLoaded: Boolean = false,
    val viewsBeforeHermes: Int = 0,
    val viewsCreatedOnAdopt: Int = -1,
    val adoptedNodes: Long = 0L,
    val firstCommitMs: Double = 0.0,
    val hermesCreateMs: Double = 0.0,
    val evalMs: Double = 0.0,
    val lastLayoutMs: Double = 0.0,
    val lastHostCalls: Long = 0L,
    val prefetchesStarted: Int = 0,
    val prefetchesClaimed: Int = 0,
)

/**
 * Decides when an IME insets change is itself a settled show or hide. Android hands the root view
 * the end-state insets of an animated IME change between the animation's onPrepare and onStart
 * (before the window re-lays out), so from onPrepare to onEnd the animation reports the change:
 * willShow/willHide on start and didShow/didHide on end, once each.
 */
internal class ImeInsetsGate {
    private var animating = false

    fun prepare() {
        animating = true
    }

    fun end() {
        animating = false
    }

    fun reportsChange(previousPx: Int, currentPx: Int): Boolean = currentPx != previousPx && !animating
}

/**
 * Decides whether an unhandled [KeyEvent.KEYCODE_ESCAPE] should hide the soft keyboard.
 * Gboard's QWERTY layout dismisses itself on Escape, while numeric/phone layouts let Escape fall
 * through to the focused [EditText]; handling the unhandled key-up keeps Escape dismissal
 * consistent across input modes without stealing keys from the IME or JS handlers.
 */
internal fun shouldDismissSoftKeyboardOnEscape(
    keyCode: Int,
    action: Int,
    isCanceled: Boolean,
    hasFocusedEditText: Boolean,
    imeVisible: Boolean,
): Boolean =
    keyCode == KeyEvent.KEYCODE_ESCAPE &&
        action == KeyEvent.ACTION_UP &&
        !isCanceled &&
        hasFocusedEditText &&
        imeVisible

internal fun computeImeKeyboardAvoidance(
    rootHeightPx: Int,
    effBottomInsetPx: Int,
    imeOverlapPx: Int,
    focusedBottomUntranslatedPx: Float,
    availScrollPx: Int,
    marginPx: Float,
): Pair<Int, Float> {
    if (imeOverlapPx <= 0 || rootHeightPx <= 0) return 0 to 0f
    val visibleBottomPx = (rootHeightPx - effBottomInsetPx - imeOverlapPx).toFloat()
    val targetBottomPx = (visibleBottomPx - marginPx).coerceAtLeast(0f)
    var neededShift = focusedBottomUntranslatedPx - targetBottomPx
    if (neededShift <= 0f) return 0 to 0f
    var scrollBy = 0
    if (availScrollPx > 0) {
        scrollBy = minOf(neededShift.roundToInt(), availScrollPx)
        neededShift -= scrollBy.toFloat()
    }
    val panPx = if (neededShift > 0f) -neededShift.coerceAtMost(imeOverlapPx.toFloat()) else 0f
    return scrollBy to panPx
}

internal class BakeHostEventQueue {
    private val pending = ArrayList<Pair<String, Any?>>()

    val size: Int
        get() = pending.size

    fun enqueue(name: String, payload: Any?) {
        pending.add(name to payload)
    }

    fun drain(): List<Pair<String, Any?>> {
        if (pending.isEmpty()) return emptyList()
        val copy = ArrayList(pending)
        pending.clear()
        return copy
    }

    fun clear() {
        pending.clear()
    }
}

internal class BakeVisibilityTracker {
    var currentState: String = "visible"
        private set

    fun transition(nextState: String, onChanged: (String) -> Unit): Boolean {
        if (nextState != "visible" && nextState != "hidden") return false
        if (nextState == currentState) return false
        currentState = nextState
        onChanged(nextState)
        return true
    }
}

internal fun computeViewDocumentRectDp(
    v: View,
    pageScrollView: View,
    pageLoc: IntArray,
    pageScrollX: Int,
    pageScrollY: Int,
    density: Float,
    tmpLoc: IntArray = IntArray(2),
): DoubleArray {
    val w = v.width.toFloat()
    val h = v.height.toFloat()
    val m = Matrix()
    var cur: View? = v
    var reachedPage = false
    while (cur != null) {
        if (cur === pageScrollView) {
            reachedPage = true
            break
        }
        val anim = BakeStickyHelper.activeAnimationMatrix(cur) ?: cur.animationMatrix
        if (anim != null && !anim.isIdentity) {
            m.postConcat(anim)
        }
        val vm = cur.matrix
        if (vm != null && !vm.isIdentity) {
            m.postConcat(vm)
        }
        val parent = cur.parent as? View
        val sx = parent?.scrollX ?: 0
        val sy = parent?.scrollY ?: 0
        m.postTranslate((cur.left - sx).toFloat(), (cur.top - sy).toFloat())
        cur = parent
    }
    if (reachedPage) {
        m.postTranslate(pageScrollX.toFloat(), pageScrollY.toFloat())
        val pts = floatArrayOf(0f, 0f, w, 0f, 0f, h, w, h)
        m.mapPoints(pts)
        var minX = pts[0]
        var maxX = pts[0]
        var minY = pts[1]
        var maxY = pts[1]
        var idx = 2
        while (idx < pts.size) {
            val px = pts[idx]
            val py = pts[idx + 1]
            if (px < minX) minX = px
            if (px > maxX) maxX = px
            if (py < minY) minY = py
            if (py > maxY) maxY = py
            idx += 2
        }
        return doubleArrayOf(
            minX.toDouble() / density,
            minY.toDouble() / density,
            (maxX - minX).toDouble() / density,
            (maxY - minY).toDouble() / density,
        )
    }
    // Fallback for views outside `pageScrollView` (e.g. modal Dialog windows): align the view's
    // transformed 4 corners with `getLocationOnScreen` (which reports the transformed (0,0) corner).
    v.getLocationOnScreen(tmpLoc)
    val originDocX = (tmpLoc[0] - pageLoc[0] + pageScrollX).toFloat()
    val originDocY = (tmpLoc[1] - pageLoc[1] + pageScrollY).toFloat()
    val anim = BakeStickyHelper.activeAnimationMatrix(v) ?: v.animationMatrix
    val vm = v.matrix
    val hasAnim = anim != null && !anim.isIdentity
    val hasVm = vm != null && !vm.isIdentity
    if (!hasAnim && !hasVm) {
        return doubleArrayOf(
            originDocX.toDouble() / density,
            originDocY.toDouble() / density,
            w.toDouble() / density,
            h.toDouble() / density,
        )
    }
    val pts = floatArrayOf(0f, 0f, w, 0f, 0f, h, w, h)
    if (hasAnim) anim!!.mapPoints(pts)
    if (hasVm) vm!!.mapPoints(pts)
    val dx = originDocX - pts[0]
    val dy = originDocY - pts[1]
    var minX = pts[0] + dx
    var maxX = minX
    var minY = pts[1] + dy
    var maxY = minY
    var idx = 2
    while (idx < pts.size) {
        val px = pts[idx] + dx
        val py = pts[idx + 1] + dy
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
        idx += 2
    }
    return doubleArrayOf(
        minX.toDouble() / density,
        minY.toDouble() / density,
        (maxX - minX).toDouble() / density,
        (maxY - minY).toDouble() / density,
    )
}

internal fun resolveDumpLineCount(coreLines: Int, viewLines: Int): Int =
    if (coreLines == 0) 0 else viewLines

internal data class FixedScrimMatch(val view: View, val argb: Int)

internal fun findFixedFullViewportScrim(
    container: ViewGroup,
    vpW: Int,
    vpH: Int,
    depth: Int = 0,
    insideFixed: Boolean = false,
    inheritedAlpha: Float = 1f,
    allowZeroAlpha: Boolean = false,
): FixedScrimMatch? {
    if (depth > 3 || vpW <= 1 || vpH <= 1) return null
    val minW = vpW * 0.95f
    val minH = vpH * 0.95f
    val maxNonFixedH = vpH * 1.15f
    for (i in container.childCount - 1 downTo 0) {
        val child = container.getChildAt(i)
        if (child.visibility != View.VISIBLE) continue
        val effAlphaMul = inheritedAlpha * child.alpha
        if (!allowZeroAlpha && effAlphaMul <= 0.01f) continue
        val isFixed = insideFixed || BakeStickyHelper.isFixed(child)
        val coversViewport = child.width >= minW && child.height >= minH
        if (coversViewport && (isFixed || child.height <= maxNonFixedH)) {
            val bgArgb = (child as? BakeView)?.currentBackgroundArgb()
                ?: (child.background as? ColorDrawable)?.color
            if (bgArgb != null) {
                val bgA = ((bgArgb ushr 24) and 0xFF) / 255f
                val effA = (bgA * effAlphaMul).coerceIn(0f, 1f)
                val alphaMatches = if (allowZeroAlpha) {
                    (isFixed && bgA in 0.05f..0.95f && effA <= 0.95f) || effA in 0.05f..0.95f
                } else {
                    effA in 0.05f..0.95f
                }
                if (alphaMatches) {
                    val r = Color.red(bgArgb) / 255f
                    val g = Color.green(bgArgb) / 255f
                    val b = Color.blue(bgArgb) / 255f
                    val lum = 0.2126f * r + 0.7152f * g + 0.0722f * b
                    if (lum < 0.35f) {
                        val combinedArgb = Color.argb(
                            (effA * 255f).roundToInt().coerceIn(0, 255),
                            Color.red(bgArgb),
                            Color.green(bgArgb),
                            Color.blue(bgArgb),
                        )
                        return FixedScrimMatch(child, combinedArgb)
                    }
                }
            }
        }
        if (child is ViewGroup) {
            val nested = findFixedFullViewportScrim(
                child,
                vpW,
                vpH,
                depth + 1,
                isFixed,
                effAlphaMul,
                allowZeroAlpha,
            )
            if (nested != null) return nested
        }
    }
    return null
}

internal class BakeDecorOuterScrimView(context: Context) : View(context) {
    var scrimArgb: Int = 0
        private set
    val cutoutRect = Rect()
    /** The band below the page under a bottom sheet (`bottomBandBelow`), painted the sheet's
     *  background; empty when there is none. */
    val sheetBandRect = Rect()
    var sheetBandArgb: Int = 0
        private set
    var onOuterBandTap: (() -> Unit)? = null
    private var downInOuterBand = false
    private val tap = BakeTapGesture(android.view.ViewConfiguration.get(context).scaledTouchSlop.toFloat())

    fun update(
        argb: Int,
        cutoutL: Int,
        cutoutT: Int,
        cutoutR: Int,
        cutoutB: Int,
        band: IntArray? = null,
        bandArgb: Int = 0,
        onTap: (() -> Unit)?,
    ) {
        val bandArgbNow = if (band == null) 0 else bandArgb
        val changed = scrimArgb != argb || sheetBandArgb != bandArgbNow ||
            (band == null) != sheetBandRect.isEmpty ||
            (band != null && (sheetBandRect.left != band[0] || sheetBandRect.top != band[1] ||
                sheetBandRect.right != band[2] || sheetBandRect.bottom != band[3])) ||
            cutoutRect.left != cutoutL ||
            cutoutRect.top != cutoutT ||
            cutoutRect.right != cutoutR ||
            cutoutRect.bottom != cutoutB
        scrimArgb = argb
        cutoutRect.set(cutoutL, cutoutT, cutoutR, cutoutB)
        if (band == null) sheetBandRect.setEmpty() else sheetBandRect.set(band[0], band[1], band[2], band[3])
        sheetBandArgb = bandArgbNow
        onOuterBandTap = onTap
        if (changed) {
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (((scrimArgb ushr 24) and 0xFF) == 0) return
        if (!cutoutRect.isEmpty) {
            val save = canvas.save()
            if (Build.VERSION.SDK_INT >= 26) {
                canvas.clipOutRect(cutoutRect)
            } else {
                @Suppress("DEPRECATION")
                canvas.clipRect(cutoutRect, Region.Op.DIFFERENCE)
            }
            canvas.drawColor(scrimArgb)
            canvas.restoreToCount(save)
        } else {
            canvas.drawColor(scrimArgb)
        }
        if (!sheetBandRect.isEmpty && ((sheetBandArgb ushr 24) and 0xFF) != 0) {
            val save = canvas.save()
            canvas.clipRect(sheetBandRect)
            canvas.drawColor(sheetBandArgb)
            canvas.restoreToCount(save)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (visibility != VISIBLE) return false
        val x = event.x.roundToInt()
        val y = event.y.roundToInt()
        // The band under a sheet is the sheet's: a touch there does not light-dismiss it.
        val insideRoot = (!cutoutRect.isEmpty && cutoutRect.contains(x, y)) ||
            (!sheetBandRect.isEmpty && sheetBandRect.contains(x, y))
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (insideRoot) {
                    downInOuterBand = false
                    return false
                }
                downInOuterBand = true
                tap.down(event.rawX, event.rawY)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (downInOuterBand) tap.move(event.rawX, event.rawY)
                return downInOuterBand
            }
            MotionEvent.ACTION_UP -> {
                val wasOutside = downInOuterBand
                downInOuterBand = false
                // A tap closes; a drag on the band (a scroll attempt) does not, as on the web.
                if (wasOutside && !insideRoot && !tap.move(event.rawX, event.rawY)) {
                    onOuterBandTap?.invoke()
                }
                return wasOutside
            }
            MotionEvent.ACTION_CANCEL -> {
                downInOuterBand = false
                return true
            }
        }
        return false
    }
}

class BakeNativeRootView(context: Context) : ViewGroup(context) {
    companion object {
        private const val TAG = "bn"
        private const val APP_CSS_KEY = "app.css"

        /** Intent extras of a debuggable app that `bake dev` starts: its address and build number. */
        private const val EXTRA_DEV_SERVER = "bake_dev_server"
        private const val EXTRA_DEV_BUILD = "bake_dev_build"
        private val BUILTIN_MODULES = setOf("Platform", "Clipboard", "Linking", "Storage", "Share", "Haptics", "BakeDialogs", "HttpStream", "Crypto", "Keyboard")

        @Volatile
        private var libsLoaded = false

        @Volatile
        internal var skipNativeInitForTest: Boolean = false

        @JvmStatic
        fun nativeRasterizeSvg(xml: String, widthPx: Int, heightPx: Int): ByteArray? =
            rasterizeSvgViewport(xml, widthPx, heightPx, widthPx.toFloat(), heightPx.toFloat(), 1f, 0)

        internal fun rasterizeSvgViewport(
            xml: String,
            widthPx: Int,
            heightPx: Int,
            viewportWidthCss: Float,
            viewportHeightCss: Float,
            scale: Float = 1f,
            currentColorArgb: Int = 0,
        ): ByteArray? = nativeRasterizeSvgViewport(
            xml, widthPx, heightPx, viewportWidthCss, viewportHeightCss, scale, currentColorArgb,
        )

        internal fun rasterizeSvgImage(
            xml: String,
            widthPx: Int,
            heightPx: Int,
            viewportWidthCss: Float,
            viewportHeightCss: Float,
            currentColorArgb: Int = 0,
        ): ByteArray? = nativeRasterizeSvgImage(
            xml, widthPx, heightPx, viewportWidthCss, viewportHeightCss, currentColorArgb,
        )

        @JvmStatic
        private external fun nativeRasterizeSvgViewport(
            xml: String,
            widthPx: Int,
            heightPx: Int,
            viewportWidthCss: Float,
            viewportHeightCss: Float,
            scale: Float,
            currentColorArgb: Int,
        ): ByteArray?

        @JvmStatic
        private external fun nativeRasterizeSvgImage(
            xml: String,
            widthPx: Int,
            heightPx: Int,
            viewportWidthCss: Float,
            viewportHeightCss: Float,
            currentColorArgb: Int,
        ): ByteArray?

        @JvmStatic
        private external fun nativeBlurBackdropMirror(
            rgba: java.nio.ByteBuffer,
            widthPx: Int,
            heightPx: Int,
            sigmaPx: Float,
        )

        /** Register a font file (.ttf/.otf) under a family name for text rendering and measurement. */
        fun registerFont(family: String, file: File) {
            BakeTypefaceCache.registerFont(family, file)
        }

        /** Override the process default font family (e.g., for deterministic parity runs). */
        fun setDefaultFontFamily(family: String?) {
            BakeTypefaceCache.setDefaultFamily(family)
        }

        private fun ensureLibsLoaded() {
            if (libsLoaded) return
            synchronized(this) {
                if (!libsLoaded) {
                    try {
                        System.loadLibrary("hermesvm")
                    } catch (_: UnsatisfiedLinkError) {
                        // Runtime AAR links Hermes statically inside libbakenative.so
                    }
                    System.loadLibrary("bakenative")
                    libsLoaded = true
                }
            }
        }
    }

    private val density: Float = context.resources.displayMetrics.density
    private var nativeHandle: Long = 0L

    fun interface MountLoader {
        fun load(root: BakeNativeRootView, widthDp: Float, heightDp: Float)
    }

    private var isContainerMounted = false
    private var mountedInsets: WindowInsets? = null
    private var pendingMount: MountLoader? = null

    /** Fill an existing container and load once at the first nonempty layout. */
    @MainThread
    fun mount(container: ViewGroup, load: MountLoader) {
        isContainerMounted = true
        pendingMount = load
        container.addView(this, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    }

    /** Opt in before loading only when this root owns the activity's screen stack. */
    @MainThread
    @JvmOverloads
    fun installScreenStack(
        activity: FragmentActivity,
        templates: Map<String, (Map<*, *>) -> BakeScreenTransition> = emptyMap(),
    ) {
        BakeNativeScreen.installStack(activity, this, templates)
    }

    private var viewportWDp: Float = 0f
    private var viewportHDp: Float = 0f
    private var insetTopDp: Float = 0f
    private var insetRightDp: Float = 0f
    private var insetBottomDp: Float = 0f
    private var insetLeftDp: Float = 0f
    private var hasExplicitSafeAreaInsets = false
    private var windowSafeTopPx = 0
    private var windowSafeRightPx = 0
    private var windowSafeBottomPx = 0
    private var windowSafeLeftPx = 0
    private var savedWindowChrome: SavedWindowChromeState? = null
    private var lastSyncedWindowChromeBg: Int = 0
    private var firstDrawLogged = false
    private var hermesStarted = false
    private var hermesStarting = false
    private var pendingHbc: ByteArray? = null
    private val createdAtMs = SystemClock.elapsedRealtime()

    // What the last `loadBundle` asked for: a dev reload opens the new build on the same screen.
    private var bundleScreen: String? = null
    private var bundleParams: Map<String, String>? = null

    // `bake dev` (BakeDevClient): the build on screen, and the `shown` frame that says so.
    private var devClient: BakeDevClient? = null
    private var devBuild: Long = 0L
    private var devShown: JSONObject? = null
    private var devReloading = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pendingHostEvents = BakeHostEventQueue()
    private data class QueuedPreHermesEvent(val target: BakeViewHost.HandlerBinding, val type: String, val payload: Double, val extra: Any?)
    private val pendingPreHermesEvents = ArrayDeque<QueuedPreHermesEvent>()
    private val visibilityTracker = BakeVisibilityTracker()
    private var activityLifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
    private var registeredLifecycleApp: Application? = null
    private var displayListener: DisplayManager.DisplayListener? = null
    private var lastDisplayRotation: Int = -1
    private var imeBottomInsetPx: Int = 0
    private var imePanOffsetPx: Float = 0f
    /** The user dragged the visual viewport (`dragVisualPan`): the keyboard avoidance keeps their
     *  pan until the keyboard goes away. */
    private var imePanByUser = false
    /** A drag that pans the visual viewport, and the pan it started from (null: none). */
    private val visualPanDrag by lazy { BakeVerticalDrag(tapTouchSlopPx.toFloat()) }
    private var visualPanStartPx: Float? = null
    private var visualPanning = false
    private var keyboardAvoidanceMode: String = "auto"
    private var imeAnimTargetOverlapPx: Int = 0
    private val imeInsetsGate = ImeInsetsGate()
    private var lastKeyboardEventPayload: Map<String, Any?>? = null
    private var lastVvOffsetTopDp: Float = -1f
    private var globalFocusChangeListener: ViewTreeObserver.OnGlobalFocusChangeListener? = null
    private var tapDownFocusedEdit: EditText? = null
    private var tapDownRawX: Float = 0f
    private var tapDownRawY: Float = 0f
    private var tapMoved: Boolean = false
    private val tapTouchSlopPx: Int = ViewConfiguration.get(context).scaledTouchSlop
    private val tapHitLoc = IntArray(2)
    private var lastVvWidthDp: Float = -1f
    private var lastVvHeightDp: Float = -1f
    private var lastVvPageLeftDp: Float = -1f
    private var lastVvPageTopDp: Float = -1f
    private var globalLayoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null
    private var motionCallbackPosted = false
    private var intrinsicCommitPending = false
    private var measuredContentHeightDp: Float = 0f
    private val moduleSubscriptions = mutableMapOf<String, BakeNativeSubscription>()
    private val moduleConstants = HashMap<String, Map<String, Any?>>()
    private val failedConstants = HashMap<String, List<String>>()

    private var modalDialog: Dialog? = null
    private var modalContainer: FrameLayout? = null
    private var modalBackdropView: View? = null
    private var hoistedModalView: View? = null
    private var hoistedModalOrigParent: ViewGroup? = null
    private var hoistedModalOrigIndex: Int = -1
    private var lastModalVpW: Float = 0f
    private var lastModalVpH: Float = 0f
    private var lastModalInsetTop: Float = 0f
    private var lastModalInsetRight: Float = 0f
    private var lastModalInsetBottom: Float = 0f
    private var lastModalInsetLeft: Float = 0f
    private var syncingOverlay: Boolean = false

    private var sheetDialog: Dialog? = null
    private var sheetContainer: FrameLayout? = null
    private var hoistedSheetView: View? = null
    private var hoistedSheetOrigParent: ViewGroup? = null
    private var hoistedSheetOrigIndex: Int = -1
    private var hoistedSheetOrigTx: Float = 0f
    private var hoistedSheetOrigTy: Float = 0f
    private var programmaticSheetDismiss: Boolean = false
    private var decorOuterScrimView: BakeDecorOuterScrimView? = null
    private var decorOuterScrimSyncPosted: Boolean = false
    private var isDispatchingDraw: Boolean = false
    private var lastOverlayBackdropArgb: Int = 0

    private inline fun <T> withDeferredListSync(block: () -> T): T {
        val prev = host.deferListSync
        host.deferListSync = true
        return try {
            block()
        } finally {
            host.deferListSync = prev
            if (!prev) {
                host.flushPendingListUpdates()
            }
        }
    }

    private val motionFrameCallback = Choreographer.FrameCallback { frameTimeNanos ->
        motionCallbackPosted = false
        val h = nativeHandle
        if (h == 0L) return@FrameCallback
        val nowMs = frameTimeNanos.toDouble() / 1_000_000.0
        val remaining = withDeferredListSync { nativeTickMotion(h, nowMs) }
        updateFitsContentIfNeeded()
        if (remaining > 0) {
            if (decorOuterScrimView != null ||
                BakeStickyHelper.hasAnyFixed() ||
                ((lastOverlayBackdropArgb ushr 24) and 0xFF) != 0
            ) {
                syncDecorOuterScrim(lastOverlayBackdropArgb, motionActive = true)
            }
            scheduleMotionFrameIfNeeded()
        } else {
            syncOverlayAndScrollLock()
        }
    }

    /** Optional APK asset folder prefix (e.g. `"octane/norrow"`) for resolving `app.css`, `asset://`, and `assets/...`. */
    var bundleAssetPrefix: String? = null
        set(value) {
            field = value
            host.bundleAssetPrefix = value
        }

    /** Optional filesystem bundle directory for resolving `app.css`, `asset://`, and `assets/...`. */
    var bundleDir: File? = null
        set(value) {
            field = value
            host.bundleDir = value
        }

    private class SavedWindowChromeState(
        val window: WeakReference<Window>,
        val decorBackground: Drawable?,
        val decorBackgroundColor: Int?,
        val statusBarColor: Int,
        val navigationBarColor: Int,
        val systemBarsAppearance: Int,
        val hasSystemBarsAppearance: Boolean,
    )

    /** When true, sizes this view's height to its document content height (`bake_node_content_height`). */
    var fitsContent: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                val h = nativeHandle
                if (h != 0L) nativeSetExternalChrome(h, !value, !value)
                if (!value) {
                    syncAutoSafeAreaInsets()
                }
                screenStack?.syncPageHeaders()
                syncHeaderChrome()
                syncPinnedTabBar()
                requestLayout()
                if (width > 0 && height > 0) {
                    layoutRootChildren(width, height)
                    syncViewportForSize(width, height)
                }
                emitVisualViewportIfChanged()
            }
        }

    /**
     * When false (default), automatically insets the page viewport (and pads pinned `<Header>` /
     * `<TabBar>` chrome) away from system bars and display cutouts reported via
     * [onApplyWindowInsets], while reporting `0dp` on protected edges to CSS `env(safe-area-inset-*)`.
     * Set to true for opt-in edge-to-edge screens that draw behind system bars.
     */
    var ignoresSafeArea: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                if (!fitsContent) {
                    syncAutoSafeAreaInsets()
                }
                screenStack?.syncPageHeaders()
                requestLayout()
                if (width > 0 && height > 0) {
                    layoutRootChildren(width, height)
                    syncViewportForSize(width, height)
                }
                emitVisualViewportIfChanged()
            }
        }

    /**
     * When false (default), strictly scopes the page background to this view and never mutates the
     * host Activity's `Window` (`decorView`, status/navigation bar colors, or system bar
     * appearance). Set to true only for full-screen / edge-to-edge screens that own the host window.
     */
    var syncsHostWindowChrome: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                if (!value) {
                    restoreWindowChrome()
                } else if (lastSyncedPageBg != 0) {
                    syncSystemBarsToPageBackground(lastSyncedPageBg)
                } else {
                    syncSystemBarsToPageBackground()
                }
            }
        }

    /** When true, `<Header>` drives the host Activity's ActionBar or [hostToolbar]. */
    var headerInHostBar: Boolean = true

    /** Optional host Toolbar to receive `<Header>` title/subtitle/actions instead of the ActionBar. */
    var hostToolbar: Toolbar? = null

    /** Invoked on the main thread when the measured document content height (dp) changes. */
    var onContentHeight: ((Float) -> Unit)? = null

    /** Optional map assigned to `globalThis.__bakeInitialProps` before evaluating `app.hbc`. */
    var initialProps: Map<String, Any?>? = null
    /** Allow cleartext `http://` Frame-0 prefetches for non-loopback hosts (default false; E2E/dev opt-in). */
    var allowHttpPrefetch: Boolean = false
    /** Optional Brownfield hook invoked before each Frame-0 prefetch request starts. Return false to skip. */
    var onPreparePrefetch: ((BakePrefetchRequest) -> Boolean)? = null
    /** Unified host request interceptor invoked on both Frame-0 prefetches and live JS `fetch()` requests. Return false to cancel/skip. */
    var onPrepareRequest: ((BakePrefetchRequest) -> Boolean)? = null
        set(value) {
            field = value
            host.onPrepareRequest = value
        }

    /** When true, holds the baked snapshot frame until [hydrate] is called explicitly. */
    var holdHydration: Boolean = false

    /** Optional text-size multiplier override (0.5..4.0). Null or non-positive follows Android `Configuration.fontScale`. */
    var fontScaleOverride: Float? = null
        set(value) {
            if (field == value) return
            field = value
            val changed = syncEnvironmentFromContext()
            val h = nativeHandle
            if (changed && h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
                withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
                onAfterNativeMutation()
            }
        }

    val isHydrated: Boolean
        get() = hermesStarted

    val isSnapshotHeld: Boolean
        get() = metrics.bakedLoaded && !hermesStarted

    var measureHermesPss: Boolean = false
    var lastViewsCreatedOnAdopt: Int = -1
        private set
    var metrics: BakeNativeMetrics = BakeNativeMetrics()
        private set
    val mountedViewCount: Int
        get() = host.viewsCreated
    var onMetricsUpdated: ((BakeNativeMetrics) -> Unit)? = null

    val host = BakeViewHost(
        context = context,
        onDispatchEvent = { nodePtr, type, payload, extra ->
            val h = nativeHandle
            if (h != 0L) {
                if (!hermesStarted) {
                    queuePreHermesEventIfEligible(nodePtr, type, payload, extra)
                } else {
                    withDeferredListSync { nativeDispatchEvent(h, nodePtr, type, payload, extra) }
                    onAfterNativeMutation()
                }
            }
        },
        onFireTimer = { timerId ->
            val h = nativeHandle
            if (h != 0L) {
                withDeferredListSync { nativeFireTimer(h, timerId) }
            }
        },
        onFireRaf = { rafId, nowMs ->
            val h = nativeHandle
            if (h != 0L) {
                withDeferredListSync { nativeFireRaf(h, rafId, nowMs) }
            }
        },
        onResolveFetch = { reqId, status, headers, body, err ->
            val h = nativeHandle
            if (h != 0L) {
                withDeferredListSync { nativeResolveFetch(h, reqId, status, headers, body, err) }
                onAfterNativeMutation()
            }
        },
        onSetScrollOffset = { nodePtr, xDp, yDp ->
            if (nodePtr != 0L) nativeSetScrollOffset(nodePtr, xDp, yDp)
        },
        onDispatchHostEvent = { name, payload ->
            val h = nativeHandle
            if (h != 0L) {
                withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
                onAfterNativeMutation()
            }
        },
        onNativeCommit = {
            onAfterNativeMutation()
        },
    ).apply {
        onScrollLimit = { nodePtr, horizontal ->
            if (nativeHandle == 0L) 0f else nativeScrollLimit(nodePtr, horizontal)
        }
        onSetListSlotRow = { listNodePtr, slotIndex, row ->
            if (listNodePtr != 0L) nativeSetListSlotRow(listNodePtr, slotIndex, row)
        }
        onSetListSlotLayout = { listNodePtr, slotIndex, row, xDp, yDp ->
            if (listNodePtr != 0L) nativeSetListSlotLayout(listNodePtr, slotIndex, row, xDp, yDp)
        }
        onSetListContentSize = { listNodePtr, widthDp, heightDp ->
            if (listNodePtr != 0L) nativeSetListContentSize(listNodePtr, widthDp, heightDp)
        }
    }

    internal val pageScrollView = BakeScroll(context).apply { alwaysClipToBounds = true }
    internal val effectiveInsetDpForTest: FloatArray
        get() = floatArrayOf(insetTopDp, insetRightDp, insetBottomDp, insetLeftDp)
    internal val viewportDpForTest: Pair<Float, Float>
        get() = viewportWDp to viewportHDp
    private var headerPage: View? = null
    private var activeHeader: BakeHeaderView? = null
    private var pinnedHeader: BakeHeaderView? = null
    private var hostHeaderBar: BakeHostHeaderBar? = null
    private var hostHeaderLooked = false
    private var pinnedTabBar: BakeTabBarView? = null
    private var tabBarHostView: ViewGroup? = null
    private val scrimView = BakeOverlayScrimView(context)
    internal var backPressOverrideForTest: (() -> Boolean)? = null
    internal val backDispatcher = BakeBackDispatcher(
        invokedDispatcherProvider = {
            if (Build.VERSION.SDK_INT >= 33) {
                findOnBackInvokedDispatcher() ?: hostActivity()?.onBackInvokedDispatcher
            } else {
                null
            }
        },
        pressedDispatcherProvider = {
            (hostActivity() as? OnBackPressedDispatcherOwner)?.onBackPressedDispatcher
        },
        onBackInvoked = {
            backPressOverrideForTest?.invoke() ?: handleBackPress()
        },
        onUnhandledFallback = {
            hostActivity()?.finishAfterTransition()
        },
    )

    init {
        if (!skipNativeInitForTest) {
            ensureLibsLoaded()
        }
        val isDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        setBackgroundColor(if (isDark) Color.BLACK else Color.WHITE)
        host.rootViewProvider = { pageScrollView }
        // A page opens with nothing focused (the body has the focus, as in a browser). Out of touch
        // mode (after key input) Android gives a new window's focus to its first focusable view, a
        // text field, which would open the keyboard: the root takes that default focus instead.
        isFocusable = true
        isFocusableInTouchMode = false
        if (Build.VERSION.SDK_INT >= 26) {
            isFocusedByDefault = true
            defaultFocusHighlightEnabled = false
        }
        host.rootScrollProvider = { pageScrollView.scrollX to pageScrollView.scrollY }
        host.onHeaderUpdated = { syncHeaderChrome() }
        pageScrollView.setBackgroundColor(Color.TRANSPARENT)
        pageScrollView.setScrollDetailHandler { xDp, yDp, hDp ->
            val h = nativeHandle
            if (h != 0L) nativeSetRootScrollOffset(h, xDp, yDp)
            if (scrimView.visibility == VISIBLE) {
                scrimView.invalidate()
            }
            if (host.backdropBlurViews.isNotEmpty()) {
                backdropBlurDirty = true
                invalidate()
            }
            if (!fitsContent) {
                val effH = if (hDp > 0f) hDp else if (viewportHDp > 0f) viewportHDp else height.toFloat() / density
                sendHostEventValue(
                    "scroll",
                    linkedMapOf<String, Any?>("y" to yDp.toDouble(), "height" to effH.toDouble()),
                )
            }
            emitVisualViewportIfChanged()
        }
        addView(pageScrollView)
        scrimView.visibility = GONE
        scrimView.translationZ = 1000f * density
        addView(scrimView)
        host.onDispatchEventFlags = { nodePtr, type, payload, extra ->
            val h = nativeHandle
            if (h != 0L) {
                if (!hermesStarted) {
                    queuePreHermesEventIfEligible(nodePtr, type, payload, extra)
                    0
                } else {
                    val flags = withDeferredListSync { nativeDispatchEventFlags(h, nodePtr, type, payload, extra) }
                    onAfterNativeMutation()
                    flags
                }
            } else {
                0
            }
        }
        host.onSettlePromise = { promiseId, ok, value ->
            settlePromise(promiseId, ok, value)
        }
        host.onDrainWorkerEvents = {
            val h = nativeHandle
            if (h != 0L) {
                if (withDeferredListSync { nativeDrainWorkerEvents(h) } > 0 && hermesStarted) {
                    onAfterNativeMutation()
                }
            }
        }
        host.onKeyboardCommand = { method, args ->
            handleKeyboardModuleCallTyped(method, args)
        }
        host.onCloseTargetsChanged = { hasTargets ->
            if (Looper.myLooper() == Looper.getMainLooper()) {
                backDispatcher.setHasTargets(hasTargets)
            } else {
                mainHandler.post { backDispatcher.setHasTargets(hasTargets) }
            }
        }
        host.onSetIntrinsicSize = { nodePtr, view, wDp, hDp ->
            val h = nativeHandle
            if (h != 0L) {
                if (nodePtr != 0L) {
                    nativeSetIntrinsicSize(nodePtr, wDp, hDp)
                } else {
                    nativeSetViewIntrinsicSize(h, view, wDp, hDp)
                }
                scheduleIntrinsicCommit()
            }
        }
        if (!skipNativeInitForTest) {
            nativeHandle = nativeCreate(host, pageScrollView)
            if (nativeHandle != 0L) {
                syncEnvironmentFromContext()
                nativeSetExternalChrome(nativeHandle, !fitsContent, !fitsContent)
            }
        }
    }

    private fun syncEnvironmentFromContext(cfg: Configuration = context.resources.configuration): Boolean {
        val h = nativeHandle
        if (h == 0L) return false
        val dark = (cfg.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val rtl = cfg.layoutDirection == View.LAYOUT_DIRECTION_RTL
        val locale = cfg.locales.get(0)?.toLanguageTag() ?: "en-US"
        nativeSetEnvironment(h, dark, density, rtl, locale)
        val fontScale = fontScaleOverride?.takeIf { it.isFinite() && it > 0f } ?: cfg.fontScale
        return withDeferredListSync { nativeSetFontScale(h, fontScale) }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val isDark = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        if (lastSyncedPageBg == 0) {
            setBackgroundColor(if (isDark) Color.BLACK else Color.WHITE)
        }
        syncEnvironmentFromContext(newConfig)
        val h = nativeHandle
        if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
            withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
            onAfterNativeMutation()
        }
    }

    /** Explicitly boot Hermes and adopt a held snapshot frame when [holdHydration] is true. */
    fun hydrate() {
        startHermesIfNeeded()
    }

    /** Returns `[topChromePx, bottomChromePx]` taken by pinned native header and tab bar. */
    fun chromeInsetsPx(): IntArray = intArrayOf(
        max(pageScrollView.top, activeInlineHeaderInsetTopPx()),
        (height - pageScrollView.bottom).coerceAtLeast(0),
    )

    /** Scrolls the page (`testId == null`) or an inner scroll container (`data-testid`) and returns `[xDp, yDp]`. */
    fun scrollContainerForTest(testId: String?, xDp: Float, yDp: Float): FloatArray? {
        val targetView: View = if (testId.isNullOrEmpty() || testId == "root") {
            pageScrollView
        } else {
            transitionSource(testId) ?: return null
        }
        val result: FloatArray = when (targetView) {
            is BakeScroll -> {
                targetView.scrollToDp(xDp, yDp, animated = false)
                floatArrayOf(targetView.scrollX.toFloat() / density, targetView.scrollY.toFloat() / density)
            }
            is BakeRecyclerList -> {
                targetView.scrollToDp(xDp, yDp, animated = false)
                val (sx, sy) = targetView.currentScrollOffsetDp()
                floatArrayOf(sx, sy)
            }
            else -> return null
        }
        val h = nativeHandle
        if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
            withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
            onAfterNativeMutation()
        }
        return result
    }

    /** Dumps the laid-out document tree in `parity5` JSON format enriched with Android view metrics. */
    fun layoutDumpJson(): String {
        val h = nativeHandle
        if (h == 0L) return "{\"nodes\":[]}"
        val raw = nativeLayoutDumpJson(h) ?: return "{\"nodes\":[]}"
        val obj = JSONObject(raw)
        val nodes = obj.optJSONArray("nodes") ?: JSONArray()
        val pageLoc = IntArray(2)
        pageScrollView.getLocationOnScreen(pageLoc)
        val pageScrollX = pageScrollView.scrollX
        val pageScrollY = pageScrollView.scrollY
        val tmpLoc = IntArray(2)
        for (i in 0 until nodes.length()) {
            val n = nodes.getJSONObject(i)
            val ptr = n.optLong("node_ptr", 0L)
            val textPtr = n.optLong("text_node_ptr", ptr)
            val v = if (ptr != 0L) nativeViewForNode(h, ptr) else null
            if (v != null && v.isAttachedToWindow) {
                val rect = computeViewDocumentRectDp(v, pageScrollView, pageLoc, pageScrollX, pageScrollY, density, tmpLoc)
                fun r3(x: Double) = Math.round(x * 1000.0) / 1000.0
                n.put("rect", JSONArray(listOf(r3(rect[0]), r3(rect[1]), r3(rect[2]), r3(rect[3]))))
                n.put("onScreen", v.visibility == View.VISIBLE && v.width > 0 && v.height > 0)
                val tv = (v as? BakeText) ?: (if (textPtr != 0L && textPtr != ptr) nativeViewForNode(h, textPtr) as? BakeText else null)
                if (tv != null) {
                    n.put("lines", resolveDumpLineCount(n.optInt("lines", -1), tv.dumpLineCount()))
                    n.put("font", tv.dumpFontFamily())
                }
            }
            n.remove("node_ptr")
            n.remove("text_node_ptr")
        }
        obj.put("source", "android")
        return obj.toString()
    }

    /** Returns the mounted platform View for a live node's `id` (or `data-testid`), e.g. for Zoom transitions. */
    fun transitionSource(id: String): View? {
        val h = nativeHandle
        if (h == 0L || id.isEmpty()) return null
        return nativeViewById(h, id)
    }

    /** [transitionSource] limited to the screen whose key is [scope], so screens can reuse an id. */
    internal fun transitionSourceWithin(scope: String, id: String): View? {
        val h = nativeHandle
        if (h == 0L || scope.isEmpty() || id.isEmpty()) return null
        return nativeViewByIdWithin(h, scope, id)
    }

    private fun scheduleIntrinsicCommit() {
        if (intrinsicCommitPending) return
        intrinsicCommitPending = true
        post {
            intrinsicCommitPending = false
            val h = nativeHandle
            if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
                withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
                onAfterNativeMutation()
            }
        }
    }

    /** Register a host-defined or generated module before loading the bundle. */
    fun registerModule(module: BakeNativeModule) {
        installGeneratedModule(module, moduleSubscriptions)
    }

    /**
     * Registers synchronous methods of [name]. The handler returns the method's value; null hands the
     * call to the module's async handler (if any), and Unit answers it with null.
     */
    fun registerModule(name: String, handler: (method: String, args: List<Any?>) -> Any?) {
        host.registerModule(name, handler)
    }

    /** Register a per-root async native module callable from JS via `await native.<name>.<method>(...)`. */
    fun registerAsyncModule(
        name: String,
        handler: (method: String, args: List<Any?>, resolve: (Any?) -> Unit, reject: (String) -> Unit) -> Unit,
    ) {
        host.registerAsyncModule(name, handler)
    }

    /** Register read-only constant properties exposed on `native.<name>.<key>` (e.g. `GalleryScreen.route`). */
    fun registerModuleConstants(name: String, constants: Map<String, Any?>) {
        failedConstants.remove(name)
        moduleConstants[name] = constants
        host.registerModule(name) { method, _ ->
            if (constants.containsKey(method)) constants[method] else null
        }
    }

    internal fun registerFailedConstants(name: String, keys: Set<String>) {
        if (keys.isNotEmpty()) failedConstants[name] = keys.toList()
    }

    internal fun sendHostEventValue(name: String, payload: Any?) {
        val h = nativeHandle
        if (h == 0L) return
        if (!hermesStarted) {
            pendingHostEvents.enqueue(name, payload)
            return
        }
        withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
        onAfterNativeMutation()
    }

    /** Send a host event from native Android code to JS listeners (`host.on(name, cb)`). */
    fun sendEvent(name: String, payload: Any? = null) {
        sendHostEventValue(name, payload)
    }

    internal fun updateVisibility(state: String) {
        visibilityTracker.transition(state) { next ->
            sendHostEventValue("__bakeVisibility", next)
        }
    }

    private fun queuePreHermesEventIfEligible(nodePtr: Long, type: String, payload: Double, extra: Any?) {
        val action = nativePreHermesInput(
            type, pendingPreHermesEvents.size, metrics.bakedLoaded, holdHydration, pendingHbc != null
        )
        if (action == 0) return
        if (action == 2) host.handlerBinding(nodePtr)?.let { target ->
            pendingPreHermesEvents.addLast(QueuedPreHermesEvent(target, type, payload, extra))
        }
        if (!hermesStarting) startHermesIfNeeded()
    }

    private fun replayPendingPreHermesEvents() {
        if (pendingPreHermesEvents.isEmpty()) return
        while (pendingPreHermesEvents.isNotEmpty()) {
            val ev = pendingPreHermesEvents.removeFirst()
            // An earlier event may have removed or rebound the next target.
            val ptr = ev.target.nodePtr
            if (nativeHandle == 0L || host.handlerBinding(ptr) !== ev.target) continue
            withDeferredListSync { nativeDispatchEventFlags(nativeHandle, ptr, ev.type, ev.payload, ev.extra) }
            onAfterNativeMutation()
        }
    }

    private fun flushPendingHostEvents() {
        val h = nativeHandle
        if (!hermesStarted || h == 0L) return
        val queued = pendingHostEvents.drain()
        if (queued.isEmpty()) return
        for ((name, payload) in queued) {
            withDeferredListSync { nativeDispatchHostEvent(h, name, payload) }
        }
        onAfterNativeMutation()
    }

    private fun resolveActivePageContainer(): BakePageContainer? {
        val page = headerPage
        return if (page != null) {
            screenStack?.pageContainerFor(page)
        } else {
            screenStack?.activePageContainer()
        }
    }

    private fun hasActiveInlineHeader(): Boolean {
        if (fitsContent) return false
        return resolveActivePageContainer()?.headerView != null
    }

    private fun activeInlineHeaderInsetTopPx(): Int {
        if (fitsContent) return 0
        return resolveActivePageContainer()?.contentInsetTopPx ?: 0
    }

    private fun effectiveSafeInsetsPx(): IntArray {
        if (fitsContent || ignoresSafeArea) return intArrayOf(0, 0, 0, 0)
        val hdr = pinnedHeader
        val headerVisible = (hdr != null && hdr.parent === this && hdr.visibility == VISIBLE) || hasActiveInlineHeader()
        val bar = pinnedTabBar
        val tabVisible = bar != null && bar.visibility == VISIBLE &&
            (bar.parent === this || (tabBarHostView != null && bar.parent === tabBarHostView))
        val top = if (headerVisible) 0 else windowSafeTopPx
        val bottom = if (tabVisible) 0 else windowSafeBottomPx
        return intArrayOf(top, windowSafeRightPx, bottom, windowSafeLeftPx)
    }

    private fun computeViewportWidthPx(w: Int): Int {
        val eff = effectiveSafeInsetsPx()
        return (w - eff[3] - eff[1]).coerceAtLeast(0)
    }

    private fun computeViewportHeightPx(h: Int): Int {
        val eff = effectiveSafeInsetsPx()
        return (h - eff[0] - eff[2]).coerceAtLeast(0)
    }

    private fun computeImeOverlapPx(overrideImePx: Int? = null): Int {
        val activeModal = modalContainer?.takeIf { modalDialog?.isShowing == true && it.height > 0 && it.isAttachedToWindow }
        val targetView: View = activeModal ?: this
        if (targetView.height <= 0 || !targetView.isAttachedToWindow) return 0
        val effBottomPx = if (activeModal != null) 0 else effectiveSafeInsetsPx()[2]
        val contentBottomPx = (targetView.height - effBottomPx).coerceAtLeast(0)
        if (Build.VERSION.SDK_INT >= 30) {
            val imePx = overrideImePx ?: imeBottomInsetPx
            val rootH = targetView.rootView?.height ?: 0
            if (imePx <= 0 || rootH <= 0) return 0
            val loc = IntArray(2)
            targetView.getLocationInWindow(loc)
            val viewBottomInWindow = loc[1] + contentBottomPx
            val visibleBottomInWindow = rootH - imePx
            return (viewBottomInWindow - visibleBottomInWindow).coerceIn(0, contentBottomPx)
        }
        val frame = Rect()
        targetView.getWindowVisibleDisplayFrame(frame)
        if (frame.height() <= 0) return 0
        val loc = IntArray(2)
        targetView.getLocationInWindow(loc)
        val viewBottomInWindow = loc[1] + contentBottomPx
        return (viewBottomInWindow - frame.bottom).coerceIn(0, contentBottomPx)
    }

    internal fun emitVisualViewportIfChanged() {
        if (!hermesStarted) return
        val effW = computeViewportWidthPx(width)
        val effH = computeViewportHeightPx(height)
        val wDp = if (effW > 0) effW.toFloat() / density else viewportWDp
        val baseHDp = if (effH > 0) effH.toFloat() / density else viewportHDp
        if (wDp <= 0f || baseHDp <= 0f) return
        val overlapDp = computeImeOverlapPx().toFloat() / density
        val visHDp = (baseHDp - overlapDp).coerceAtLeast(0f)
        val pageLeftDp = pageScrollView.scrollX.toFloat() / density
        val pageTopDp = pageScrollView.scrollY.toFloat() / density
        val offsetTopDp = (-imePanOffsetPx / density).coerceAtLeast(0f)
        if (wDp == lastVvWidthDp && visHDp == lastVvHeightDp &&
            offsetTopDp == lastVvOffsetTopDp &&
            pageLeftDp == lastVvPageLeftDp && pageTopDp == lastVvPageTopDp
        ) {
            return
        }
        lastVvWidthDp = wDp
        lastVvHeightDp = visHDp
        lastVvOffsetTopDp = offsetTopDp
        lastVvPageLeftDp = pageLeftDp
        lastVvPageTopDp = pageTopDp
        val payload = linkedMapOf<String, Any?>(
            "width" to wDp.toDouble(),
            "height" to visHDp.toDouble(),
            "offsetLeft" to 0.0,
            "offsetTop" to offsetTopDp.toDouble(),
            "pageLeft" to pageLeftDp.toDouble(),
            "pageTop" to pageTopDp.toDouble(),
            "scale" to 1.0,
        )
        sendHostEventValue("__bakeVisualViewport", payload)
    }

    private fun handleKeyboardModuleCallTyped(method: String, args: List<Any?>): Any? {
        return when (method) {
            "dismiss" -> {
                val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                val focus = findFocus() ?: modalDialog?.currentFocus ?: sheetDialog?.currentFocus
                val token = focus?.windowToken ?: windowToken
                if (token != null) {
                    imm?.hideSoftInputFromWindow(token, 0)
                }
                focus?.clearFocus()
                true
            }
            "isVisible" -> imeBottomInsetPx > 0 || computeImeOverlapPx() > 0
            "getHeight" -> {
                val hDp = (computeImeOverlapPx().toFloat() / density).toDouble()
                Math.round(hDp * 100.0) / 100.0
            }
            "setAvoidanceMode" -> {
                val nextMode = args.firstOrNull()?.toString()?.lowercase(Locale.US) ?: "auto"
                keyboardAvoidanceMode = if (nextMode == "manual") "manual" else "auto"
                updateImeKeyboardAvoidance()
                true
            }
            else -> null
        }
    }

    private fun emitKeyboardEvent(
        state: String,
        overlapPx: Int = computeImeOverlapPx(),
        targetOverlapPx: Int = overlapPx,
        progress: Float? = null,
        durationMs: Long = 0L,
    ) {
        val hDp = (overlapPx.coerceAtLeast(0).toFloat() / density).toDouble()
        val targetDp = (targetOverlapPx.coerceAtLeast(0).toFloat() / density).toDouble()
        val bottomInsetDp = if (ignoresSafeArea) (windowSafeBottomPx.toFloat() / density).toDouble() else 0.0
        val computedProgress = progress ?: when {
            state == "didShow" || (state == "willShow" && durationMs <= 0L) -> if (targetDp > 0.0) 1.0f else 0.0f
            state == "didHide" || (state == "willHide" && durationMs <= 0L) -> 0.0f
            targetDp > 0.0 -> (hDp / targetDp).toFloat().coerceIn(0f, 1f)
            else -> if (hDp > 0.0) 1.0f else 0.0f
        }
        val payload = linkedMapOf<String, Any?>(
            "state" to state,
            "height" to (Math.round(hDp * 100.0) / 100.0),
            "targetHeight" to (Math.round(targetDp * 100.0) / 100.0),
            "bottomInset" to (Math.round(bottomInsetDp * 100.0) / 100.0),
            "progress" to (Math.round(computedProgress * 1000.0) / 1000.0),
            "duration" to durationMs.toDouble(),
            "visible" to (overlapPx > 0 || imeBottomInsetPx > 0 || (state == "willShow" && targetOverlapPx > 0)),
        )
        if (state == "move" && payload == lastKeyboardEventPayload) return
        lastKeyboardEventPayload = payload
        sendHostEventValue("__bakeKeyboard", payload)
    }

    internal fun updateImeKeyboardAvoidance(explicitOverlapPx: Int? = null, explicitFocused: View? = null) {
        if (fitsContent) return
        if (keyboardAvoidanceMode == "manual") {
            imePanByUser = false
            if (imePanOffsetPx != 0f) {
                imePanOffsetPx = 0f
                pageScrollView.translationY = 0f
            }
            return
        }
        val overlapPx = explicitOverlapPx ?: computeImeOverlapPx()
        val focused = explicitFocused ?: findFocus()
        if (overlapPx <= 0 || height <= 0 || focused !is EditText) {
            imePanByUser = false
            if (imePanOffsetPx != 0f) {
                imePanOffsetPx = 0f
                pageScrollView.translationY = 0f
            }
            return
        }
        if (imePanByUser) {
            setImePan(dragVisualPan(imePanOffsetPx, 0f, overlapPx))
            return
        }
        val effBottomPx = effectiveSafeInsetsPx()[2]
        val rootLoc = IntArray(2)
        val focusLoc = IntArray(2)
        getLocationInWindow(rootLoc)
        focused.getLocationInWindow(focusLoc)
        val focusedBottomUntranslated = (focusLoc[1] - rootLoc[1] + focused.height).toFloat() - imePanOffsetPx
        val contentH = pageScrollView.getChildAt(0)?.height ?: 0
        val availScroll = if (!pageScrollView.scrollLocked) {
            (contentH - pageScrollView.height - pageScrollView.scrollY).coerceAtLeast(0)
        } else {
            0
        }
        val (scrollBy, panPx) = computeImeKeyboardAvoidance(
            rootHeightPx = height,
            effBottomInsetPx = effBottomPx,
            imeOverlapPx = overlapPx,
            focusedBottomUntranslatedPx = focusedBottomUntranslated,
            availScrollPx = availScroll,
            marginPx = 12f * density,
        )
        if (scrollBy > 0) {
            pageScrollView.scrollBy(0, scrollBy)
        }
        if (panPx != imePanOffsetPx) {
            imePanOffsetPx = panPx
            pageScrollView.translationY = panPx
        }
    }

    /** Settle a pending JS promise created by an async native module call. */
    fun settlePromise(promiseId: Long, ok: Boolean, value: Any?) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { settlePromise(promiseId, ok, value) }
            return
        }
        val h = nativeHandle
        if (h != 0L) {
            withDeferredListSync { nativeSettlePromise(h, promiseId, ok, value) }
            onAfterNativeMutation()
        }
    }

    /** Evaluate an inline JS snippet in this root's Hermes runtime (queued if Hermes has not started yet). */
    fun evalScript(code: String, url: String = "eval.js") {
        val h = nativeHandle
        if (h != 0L) {
            withDeferredListSync { nativeEvalScript(h, code, url) }
        }
    }

    /** Load a CSS stylesheet into this document. */
    fun loadStylesheet(css: String): Boolean {
        val h = nativeHandle
        return if (h != 0L) nativeLoadStylesheet(h, css) else false
    }

    /** Current intrinsic document content height in dp. */
    fun contentHeightDp(): Float {
        val h = nativeHandle
        return if (h != 0L) nativeContentHeight(h) else 0f
    }

    /**
     * Dispatch an Android Back press to JS `CloseWatcher` / overlays (`closerequest`).
     * Returns `true` if a JS watcher/overlay consumed the back press.
     */
    fun handleBackPress(): Boolean {
        val h = nativeHandle
        if (h == 0L) return false
        val flags = withDeferredListSync { nativeDispatchEventFlags(h, 0L, "closerequest", 0.0, null) }
        if (flags != 0) {
            onAfterNativeMutation()
            return true
        }
        if (!nativeTopOverlayIsModal(h)) {
            val topView = nativeTopOverlayView(h)
            if (nativeDismissTopOverlay(h)) {
                if (topView != null) {
                    host.dispatchDismissForView(topView)
                }
                if (viewportWDp > 0f && viewportHDp > 0f) {
                    withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
                }
                onAfterNativeMutation()
                return true
            }
        }
        onAfterNativeMutation()
        return false
    }

    private fun dismissSoftKeyboardOnEscape(event: KeyEvent, focusRoot: View?): Boolean {
        val focused = focusRoot?.findFocus() as? EditText
        val imeVisible = if (Build.VERSION.SDK_INT >= 30) {
            imeBottomInsetPx > 0 ||
                (focusRoot?.rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: 0) > 0
        } else {
            true
        }
        if (!shouldDismissSoftKeyboardOnEscape(
                event.keyCode,
                event.action,
                event.isCanceled,
                focused != null,
                imeVisible,
            )
        ) {
            return false
        }
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager
        val token = focused?.windowToken ?: focusRoot?.windowToken ?: windowToken
        if (token != null) {
            imm?.hideSoftInputFromWindow(token, 0)
            return true
        }
        return false
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
            if (handleBackPress()) return true
        }
        val handled = super.dispatchKeyEvent(event)
        if (!handled && dismissSoftKeyboardOnEscape(event, rootView)) return true
        return handled
    }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (ev.isFromSource(android.view.InputDevice.SOURCE_CLASS_POINTER)) {
            val vc = android.view.ViewConfiguration.get(context)
            if (host.routeWheel(ev, vc.scaledHorizontalScrollFactor, vc.scaledVerticalScrollFactor)) return true
        }
        return super.dispatchGenericMotionEvent(ev)
    }

    override fun dispatchHoverEvent(ev: MotionEvent): Boolean {
        val handled = super.dispatchHoverEvent(ev)
        host.routeHover(ev, width, height)
        return handled
    }

    private fun setImePan(panPx: Float) {
        if (panPx == imePanOffsetPx) return
        imePanOffsetPx = panPx
        pageScrollView.translationY = panPx
    }

    /**
     * A vertical drag pans the visual viewport while the keyboard covers a locked page and nothing
     * under the finger scrolls that way (`dragVisualPan`). Returns whether it took the event: the
     * children had a cancel when it began.
     */
    private fun panVisualViewport(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                visualPanning = false
                visualPanStartPx = null
                if (findFocus() is EditText && pageScrollView.scrollLocked && computeImeOverlapPx() > 0) {
                    visualPanDrag.down(ev.rawX, ev.rawY)
                    visualPanStartPx = imePanOffsetPx
                }
                return false
            }
            MotionEvent.ACTION_MOVE -> {
                val start = visualPanStartPx ?: return false
                val dy = ev.rawY - visualPanDrag.downY
                val covered = computeImeOverlapPx()
                if (!visualPanning) {
                    if (!visualPanDrag.isVertical(ev.rawX, ev.rawY) || !visualPanHasRoom(start, dy, covered)) return false
                    // A drag up moves the content down: a scroller under the finger that can goes first.
                    if (scrollsUnder(this, ev.x, ev.y, if (dy < 0) 1 else -1)) {
                        visualPanStartPx = null
                        return false
                    }
                    visualPanning = true
                    imePanByUser = true
                    val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                    super.dispatchTouchEvent(cancel)
                    cancel.recycle()
                }
                setImePan(dragVisualPan(start, dy, covered))
                emitVisualViewportIfChanged()
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                visualPanStartPx = null
                if (!visualPanning) return false
                visualPanning = false
                tapDownFocusedEdit = null
                tapMoved = false
                return true
            }
        }
        return visualPanning
    }

    /** Whether a view under `(x, y)` (in `group`'s coordinates) other than the locked page can
     *  scroll in `direction`. */
    private fun scrollsUnder(group: ViewGroup, x: Float, y: Float, direction: Int): Boolean {
        for (i in group.childCount - 1 downTo 0) {
            val c = group.getChildAt(i)
            if (c.visibility != VISIBLE) continue
            val cx = x + group.scrollX - c.left - c.translationX
            val cy = y + group.scrollY - c.top - c.translationY
            if (cx < 0 || cy < 0 || cx >= c.width || cy >= c.height) continue
            if (c !== pageScrollView && c.canScrollVertically(direction)) return true
            if (c is ViewGroup && scrollsUnder(c, cx, cy, direction)) return true
        }
        return false
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (panVisualViewport(ev)) return true
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                tapDownFocusedEdit = rootView?.findFocus() as? EditText
                tapDownOverPopover = lightDismiss.down()
                tapDownRawX = ev.rawX
                tapDownRawY = ev.rawY
                tapMoved = false
            }
            MotionEvent.ACTION_MOVE -> {
                if (!tapMoved &&
                    (abs(ev.rawX - tapDownRawX) > tapTouchSlopPx || abs(ev.rawY - tapDownRawY) > tapTouchSlopPx)
                ) {
                    tapMoved = true
                }
            }
            MotionEvent.ACTION_CANCEL -> {
                tapDownFocusedEdit = null
                tapMoved = false
            }
        }
        val handled = super.dispatchTouchEvent(ev)
        // A press no element with pointer handlers sent reaches the page root's node (the
        // document's pointerdown listeners), after the elements had it.
        host.routePagePointerDown(ev)
        if (ev.actionMasked == MotionEvent.ACTION_UP) {
            val prevFocused = tapDownFocusedEdit
            val wasTap = !tapMoved
            tapDownFocusedEdit = null
            tapMoved = false
            if (wasTap) lightDismiss.tap(ev.x, ev.y, pageScrollView.x, pageScrollView.y, density)
            // A press whose pointerdown default the page prevented keeps the focus where it is.
            if (wasTap && prevFocused != null && rootView?.findFocus() === prevFocused &&
                !host.pointerDownPrevented(ev.downTime)
            ) {
                prevFocused.getLocationOnScreen(tapHitLoc)
                val rx = ev.rawX
                val ry = ev.rawY
                val inside = rx >= tapHitLoc[0] && rx <= tapHitLoc[0] + prevFocused.width &&
                    ry >= tapHitLoc[1] && ry <= tapHitLoc[1] + prevFocused.height
                if (!inside) {
                    // View posts performClick on ACTION_UP. Let a toolbar click transfer
                    // focus before deciding whether this tap should dismiss the IME.
                    post {
                        if (rootView?.findFocus() === prevFocused) dismissKeyboardForUserInteraction(this)
                    }
                }
            }
        }
        val down = ev.actionMasked == MotionEvent.ACTION_DOWN
        return handled ||
            keepsUnclaimedPress(down, handled, down && tapDownFocusedEdit != null, down && tapDownOverPopover)
    }

    fun setSafeAreaInsets(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        hasExplicitSafeAreaInsets = true
        applyEffectiveNativeInsets(topDp, rightDp, bottomDp, leftDp)
    }

    private fun syncAutoSafeAreaInsets() {
        if (fitsContent || hasExplicitSafeAreaInsets) return
        if (ignoresSafeArea) {
            applyEffectiveNativeInsets(
                windowSafeTopPx.toFloat() / density,
                windowSafeRightPx.toFloat() / density,
                windowSafeBottomPx.toFloat() / density,
                windowSafeLeftPx.toFloat() / density,
            )
        } else {
            applyEffectiveNativeInsets(0f, 0f, 0f, 0f)
        }
    }

    private fun applyEffectiveNativeInsets(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        if (topDp == insetTopDp && rightDp == insetRightDp && bottomDp == insetBottomDp && leftDp == insetLeftDp) {
            return
        }
        insetTopDp = topDp
        insetRightDp = rightDp
        insetBottomDp = bottomDp
        insetLeftDp = leftDp
        if (width > 0 && height > 0 && (pinnedHeader != null || pinnedTabBar != null || screenStack != null)) {
            screenStack?.syncPageHeaders()
            layoutRootChildren(width, height)
        }
        val h = nativeHandle
        if (h == 0L) return
        nativeSetInsets(h, topDp, rightDp, bottomDp, leftDp)
        if (viewportWDp > 0f && viewportHDp > 0f) {
            withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
            onAfterNativeMutation()
        }
    }

    /**
     * Loads a Signal Engine bundle directory (`app.hbc`/`app.js`, `manifest.json`, `frames/<screen>.baked`
     * or `frame.baked`) resolving `screen -> manifest.screenRules (native KV) -> manifest.defaultScreen`
     * fail-closed through `bake-core`. Optional structured `params` fill `bakedParam(...)` slots on frame 0
     * before Hermes starts.
     */
    private var screenGroupStorageKey: String = "default"

    private fun screenGroupPrefs() =
        context.getSharedPreferences("bakenative.screen_group", Context.MODE_PRIVATE)

    private fun readSavedScreenGroup(key: String): String? =
        runCatching { screenGroupPrefs().getString(key, null)?.trim()?.takeIf { it.isNotEmpty() } }.getOrNull()

    private fun writeSavedScreenGroup(key: String, group: String?) {
        runCatching {
            val ed = screenGroupPrefs().edit()
            if (group.isNullOrEmpty()) ed.remove(key) else ed.putString(key, group)
            ed.commit()
        }
    }

    fun loadBundle(
        directory: File,
        initialWidthDp: Float,
        initialHeightDp: Float,
        screen: String? = null,
        params: Map<String, String>? = null,
    ) {
        val h = nativeHandle
        if (h == 0L) return
        bundleDir = directory
        bundleAssetPrefix = null
        bundleScreen = screen
        bundleParams = params
        screenGroupStorageKey = "dir:${directory.absolutePath}"
        host.onSetScreenGroup = { grp -> writeSavedScreenGroup(screenGroupStorageKey, grp) }
        val hbcFile = File(directory, "app.hbc").takeIf { it.isFile }
            ?: File(directory, "app.js").takeIf { it.isFile }
            ?: return
        val hbcBytes = runCatching { hbcFile.readBytes() }.getOrNull() ?: return
        val manifestFile = File(directory, "manifest.json")
        val manifestJson = runCatching {
            if (manifestFile.isFile) manifestFile.readText(Charsets.UTF_8) else null
        }.getOrNull()
        val savedGroup = readSavedScreenGroup(screenGroupStorageKey)
        val resolved = nativeResolveScreen(manifestJson, screen, savedGroup, encodeParamsJson(params))
        val activeScreen = resolved?.getOrNull(0)
        val frameRelPath = resolved?.getOrNull(1)
        val activeGroup = resolved?.getOrNull(2)
        val resolvedParamsJson = resolved?.getOrNull(3)
        nativeSetScreen(h, activeScreen)
        nativeSetScreenGroup(h, activeGroup)
        nativeSetScreenParams(h, resolvedParamsJson)
        if (resolved != null) {
            startPrefetchesForManifest(manifestJson, activeScreen, resolvedParamsJson)
        } else {
            host.prefetchStore.cancelAll()
            metrics = metrics.copy(prefetchesStarted = 0, prefetchesClaimed = 0)
        }

        var bakedBytes: ByteArray? = null
        if (!frameRelPath.isNullOrEmpty()) {
            val frameFile = File(directory, frameRelPath)
            bakedBytes = runCatching {
                if (frameFile.isFile) frameFile.readBytes() else null
            }.getOrNull()
            if (bakedBytes == null && manifestJson == null && screen == null && frameRelPath == "frame.baked") {
                val legacy = File(directory, "app.baked")
                bakedBytes = runCatching { if (legacy.isFile) legacy.readBytes() else null }.getOrNull()
            }
        }
        loadBundle(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
    }

    /**
     * Loads a Signal Engine bundle packaged under APK assets (`assetPrefix`) resolving
     * `screen -> manifest.screenRules (native KV) -> manifest.defaultScreen` fail-closed.
     * Optional structured `params` fill `bakedParam(...)` slots on frame 0 before Hermes starts.
     */
    fun loadBundleFromAssets(
        assetPrefix: String,
        initialWidthDp: Float,
        initialHeightDp: Float,
        screen: String? = null,
        params: Map<String, String>? = null,
    ) {
        val h = nativeHandle
        if (h == 0L) return
        val prefix = assetPrefix.trimEnd('/')
        bundleDir = null
        bundleAssetPrefix = prefix
        bundleScreen = screen
        bundleParams = params
        screenGroupStorageKey = "assets:$prefix"
        host.onSetScreenGroup = { grp -> writeSavedScreenGroup(screenGroupStorageKey, grp) }
        val hbcBytes = runCatching { context.assets.open("$prefix/app.hbc").use { it.readBytes() } }.getOrNull()
            ?: runCatching { context.assets.open("$prefix/app.js").use { it.readBytes() } }.getOrNull()
            ?: return
        val manifestJson = runCatching {
            context.assets.open("$prefix/manifest.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        }.getOrNull()
        val savedGroup = readSavedScreenGroup(screenGroupStorageKey)
        val resolved = nativeResolveScreen(manifestJson, screen, savedGroup, encodeParamsJson(params))
        val activeScreen = resolved?.getOrNull(0)
        val frameRelPath = resolved?.getOrNull(1)
        val activeGroup = resolved?.getOrNull(2)
        val resolvedParamsJson = resolved?.getOrNull(3)
        nativeSetScreen(h, activeScreen)
        nativeSetScreenGroup(h, activeGroup)
        nativeSetScreenParams(h, resolvedParamsJson)
        if (resolved != null) {
            startPrefetchesForManifest(manifestJson, activeScreen, resolvedParamsJson)
        } else {
            host.prefetchStore.cancelAll()
            metrics = metrics.copy(prefetchesStarted = 0, prefetchesClaimed = 0)
        }

        var bakedBytes: ByteArray? = null
        if (!frameRelPath.isNullOrEmpty()) {
            bakedBytes = runCatching {
                context.assets.open("$prefix/$frameRelPath").use { it.readBytes() }
            }.getOrNull()
            if (bakedBytes == null && manifestJson == null && screen == null && frameRelPath == "frame.baked") {
                bakedBytes = runCatching {
                    context.assets.open("$prefix/app.baked").use { it.readBytes() }
                }.getOrNull()
            }
        }
        loadBundle(bakedBytes, hbcBytes, initialWidthDp, initialHeightDp)
    }

    private fun startPrefetchesForManifest(
        manifestJson: String?,
        resolvedScreen: String?,
        resolvedParamsJson: String?,
    ) {
        host.prefetchStore.cancelAll()
        metrics = metrics.copy(prefetchesStarted = 0, prefetchesClaimed = 0)
        if (manifestJson.isNullOrEmpty()) return
        val keysJson = nativePrefetchInputKeys(manifestJson, resolvedScreen) ?: return
        val keysObj = runCatching { JSONObject(keysJson) }.getOrNull() ?: return

        val propsObj = JSONObject()
        val propKeys = keysObj.optJSONArray("props")
        if (propKeys != null && initialProps != null) {
            for (i in 0 until propKeys.length()) {
                val path = propKeys.optString(i, "")
                if (path.isEmpty()) continue
                val scalar = readNestedPropScalar(initialProps!!, path)
                if (scalar != null) propsObj.put(path, scalar)
            }
        }

        val storageObj = JSONObject()
        val storageKeys = keysObj.optJSONArray("storage")
        if (storageKeys != null) {
            for (i in 0 until storageKeys.length()) {
                val key = storageKeys.optString(i, "")
                if (key.isEmpty()) continue
                val scalar = host.readStorageScalar(key)
                if (scalar != null) storageObj.put(key, scalar)
            }
        }

        val resolvedJson = nativeResolvePrefetches(
            manifestJson,
            resolvedScreen,
            resolvedParamsJson,
            if (propsObj.length() > 0) propsObj.toString() else null,
            if (storageObj.length() > 0) storageObj.toString() else null,
            allowHttpPrefetch,
        ) ?: return
        host.onPrefetchClaimed = { count ->
            metrics = metrics.copy(prefetchesClaimed = count)
            onMetricsUpdated?.invoke(metrics)
        }
        host.prefetchStore.startFromResolvedJson(
            resolvedJson,
            onPrepare = { req -> (onPrepareRequest ?: onPreparePrefetch)?.invoke(req) ?: true },
            allowHttp = allowHttpPrefetch,
            onPersistStorage = { key, value -> host.writeStorageScalar(key, value) },
        )
        metrics = metrics.copy(
            prefetchesStarted = host.prefetchStore.startedCount,
            prefetchesClaimed = host.prefetchStore.claimedCount,
        )
    }

    private fun readNestedPropScalar(root: Map<String, Any?>, dottedPath: String): String? {
        val parts = dottedPath.split('.')
        var cur: Any? = root
        for (p in parts) {
            cur = (cur as? Map<*, *>)?.get(p) ?: return null
        }
        return when (cur) {
            is String -> cur
            is Boolean -> cur.toString()
            is Double -> {
                if (cur.isFinite() && cur % 1.0 == 0.0 && cur >= Long.MIN_VALUE && cur <= Long.MAX_VALUE) {
                    cur.toLong().toString()
                } else {
                    cur.toString()
                }
            }
            is Float -> {
                if (cur.isFinite() && cur % 1.0f == 0.0f && cur >= Long.MIN_VALUE && cur <= Long.MAX_VALUE) {
                    cur.toLong().toString()
                } else {
                    cur.toString()
                }
            }
            is Number -> cur.toString()
            else -> null
        }
    }

    private fun encodeParamsJson(params: Map<String, String>?): String? {
        if (params.isNullOrEmpty()) return null
        val obj = JSONObject()
        for ((k, v) in params) {
            if (k.isNotEmpty()) obj.put(k, v)
        }
        return if (obj.length() > 0) obj.toString() else null
    }

    fun loadBundle(
        bakedBytes: ByteArray?,
        hbcBytes: ByteArray,
        initialWidthDp: Float,
        initialHeightDp: Float,
    ) {
        val h = nativeHandle
        if (h == 0L) return
        pendingPreHermesEvents.clear()

        viewportWDp = initialWidthDp
        viewportHDp = initialHeightDp
        pendingHbc = hbcBytes
        connectDevServerFromIntentIfNeeded()

        // Load bundled @font-face fonts from manifest.json BEFORE frame-0 commit so icon fonts
        // (e.g. Material Symbols PUA glyphs) render and measure accurately on the very first frame.
        loadAutoFontsIfAvailable()

        // With a dev server, app.css is the sheet a `css` frame replaces: it goes in first, and a
        // baked frame's own copy of it then adds nothing.
        val cssBeforeBaked = devClient != null
        if (cssBeforeBaked) loadAutoCssIfAvailable(h)

        val bakedRc = if (bakedBytes != null) {
            nativeLoadBaked(h, bakedBytes, hbcBytes)
        } else {
            -1
        }

        if (bakedRc == 0) {
            val tCommit0 = SystemClock.elapsedRealtimeNanos()
            val stats = withDeferredListSync { nativeCommit(h, initialWidthDp, initialHeightDp, density) }
            val firstCommitMs = (SystemClock.elapsedRealtimeNanos() - tCommit0) / 1_000_000.0
            val now = SystemClock.uptimeMillis()
            val visited = stats?.getOrNull(0) ?: 0L
            val hostCalls = stats?.getOrNull(1) ?: 0L
            val layoutMs = (stats?.getOrNull(2) ?: 0L) / 1000.0
            metrics = metrics.copy(
                bakedLoaded = true,
                viewsBeforeHermes = host.viewsCreated,
                firstCommitMs = firstCommitMs,
                lastLayoutMs = layoutMs,
                lastHostCalls = hostCalls,
            )
            onMetricsUpdated?.invoke(metrics)
            onAfterNativeMutation()
            Log.d("BakeNative", "first frame committed")
            Log.i(
                TAG,
                "firstCommit=$now views=${host.viewsCreated} visited=$visited hostCalls=$hostCalls layoutMs=$layoutMs"
            )
            if (!holdHydration) {
                Choreographer.getInstance().postFrameCallback {
                    post { startHermesIfNeeded() }
                }
            } else {
                noteDevShown("baked")
            }
        } else {
            // Auto-load app.css when no baked snapshot is loaded
            if (!cssBeforeBaked) loadAutoCssIfAvailable(h)
            if (bakedBytes != null) {
                Log.w("BakeNative", "first_screen failed ($bakedRc); mounting bundle sent with the hydration")
            }
            Log.w(TAG, "bakedUnavailable rc=$bakedRc -> mounting from JS")
            startHermesIfNeeded()
        }
    }

    private fun loadAutoCssIfAvailable(handle: Long) {
        val css: String? = runCatching {
            val dir = bundleDir
            if (dir != null) {
                val f = File(dir, "app.css")
                if (f.isFile) return@runCatching f.readText(Charsets.UTF_8)
            }
            val prefix = bundleAssetPrefix?.trimEnd('/')
            if (!prefix.isNullOrEmpty()) {
                return@runCatching context.assets.open("$prefix/app.css").bufferedReader(Charsets.UTF_8).use { it.readText() }
            }
            null
        }.getOrNull()
        if (!css.isNullOrBlank()) {
            // Keyed, so a dev `css` frame for `app.css` replaces it where it stands in the cascade.
            nativeSetStylesheet(handle, APP_CSS_KEY, css)
        }
    }

    private fun loadAutoFontsIfAvailable() {
        val manifestText: String? = runCatching {
            val dir = bundleDir
            if (dir != null) {
                val f = File(dir, "manifest.json")
                if (f.isFile) return@runCatching f.readText(Charsets.UTF_8)
            }
            val prefix = bundleAssetPrefix?.trimEnd('/')
            if (!prefix.isNullOrEmpty()) {
                return@runCatching context.assets.open("$prefix/manifest.json")
                    .bufferedReader(Charsets.UTF_8)
                    .use { it.readText() }
            }
            null
        }.getOrNull()
        if (manifestText.isNullOrBlank()) {
            BakeFontRegistry.replaceManifestFontFaces(emptyList())
            return
        }

        val parsedRules = ArrayList<BakeFontFaceRule>()
        runCatching {
            val manifest = JSONObject(manifestText)
            val fonts = manifest.optJSONArray("fonts") ?: return@runCatching
            val dir = bundleDir
            val prefix = bundleAssetPrefix?.trimEnd('/')
            for (i in 0 until fonts.length()) {
                val entry = fonts.optJSONObject(i) ?: continue
                val family = entry.optString("family").trim().ifEmpty { "bundled-font-$i" }
                val weightRaw = entry.optString("weight").trim()
                val styleRaw = entry.optString("style").trim()
                val cssDecl = entry.optString("css").trim()
                val (wMin, wMax) = parseCssWeightRange(weightRaw)
                val isItalic = styleRaw.equals("italic", ignoreCase = true) ||
                    styleRaw.startsWith("oblique", ignoreCase = true)
                val unicodeRanges = parseCssUnicodeRanges(cssDecl)
                val isVariable = wMin < wMax
                val sources = entry.optJSONArray("sources") ?: continue
                for (j in 0 until sources.length()) {
                    val src = sources.optJSONObject(j) ?: continue
                    var rawUrl = src.optString("url").trim()
                    while (rawUrl.startsWith("./")) rawUrl = rawUrl.removePrefix("./")
                    rawUrl = rawUrl.trimStart('/')
                    if (rawUrl.isEmpty()) continue
                    val lower = rawUrl.lowercase()
                    if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) continue
                    if (dir != null) {
                        val file = File(dir, rawUrl)
                        if (file.isFile) {
                            BakeTypefaceCache.registerFont(family, file)
                            parsedRules.add(
                                BakeFontFaceRule(
                                    family = family,
                                    familyLower = family.lowercase(java.util.Locale.US),
                                    weightMin = wMin,
                                    weightMax = wMax,
                                    italic = isItalic,
                                    unicodeRanges = unicodeRanges,
                                    file = file,
                                    assetPath = null,
                                    assets = null,
                                    isVariable = isVariable,
                                ),
                            )
                            break
                        }
                    } else if (!prefix.isNullOrEmpty()) {
                        val assetPath = "$prefix/$rawUrl"
                        BakeTypefaceCache.registerAssetFont(family, context.assets, assetPath)
                        parsedRules.add(
                            BakeFontFaceRule(
                                family = family,
                                familyLower = family.lowercase(java.util.Locale.US),
                                weightMin = wMin,
                                weightMax = wMax,
                                italic = isItalic,
                                unicodeRanges = unicodeRanges,
                                file = null,
                                assetPath = assetPath,
                                assets = context.assets,
                                isVariable = isVariable,
                            ),
                        )
                        break
                    }
                }
            }
        }
        BakeFontRegistry.replaceManifestFontFaces(parsedRules)
    }

    private fun queuePreEvalBootstrap(handle: Long) {
        initialProps?.let { props ->
            if (props.isNotEmpty()) {
                nativeSetGlobal(handle, "__bakeInitialProps", props)
            }
        }
        val knownModules = (BUILTIN_MODULES + host.registeredModuleNames() + moduleConstants.keys).toList()
        nativeSetGlobal(handle, "__bnAllowedModules", knownModules)
        nativeSetGlobal(handle, "__bnModuleConstants", HashMap(moduleConstants))
        if (failedConstants.isNotEmpty()) nativeSetGlobal(handle, "__bnFailedConstants", HashMap(failedConstants))

        val shim = """
            (function() {
              var rawNative = globalThis.native;
              var allowedList = globalThis.__bnAllowedModules || [];
              var constants = globalThis.__bnModuleConstants || {};
              var failures = globalThis.__bnFailedConstants || {};
              delete globalThis.__bnFailedConstants;
              delete globalThis.__bnAllowedModules;
              delete globalThis.__bnModuleConstants;
              if (!rawNative) return;
              var allowed = {};
              for (var i = 0; i < allowedList.length; i++) allowed[allowedList[i]] = true;
              var asyncMethods = {
                Clipboard: { writeText: 1, setString: 1, readText: 1, getString: 1 },
                Linking: { openURL: 1, canOpenURL: 1, getInitialURL: 1, openSettings: 1, openNotificationSettings: 1 },
                Share: { share: 1 },
                Storage: { get: 1, getItem: 1, set: 1, setItem: 1, remove: 1, removeItem: 1, clear: 1, keys: 1 },
                Platform: { delay: 1 },
                BakeDialogs: { alert: 1, confirm: 1, prompt: 1, showAlert: 1 }
              };
              var wrapped = {};
              globalThis.native = new Proxy(rawNative, {
                get: function(target, prop) {
                  if (prop === '${'$'}views') return target['${'$'}views'];
                  if (typeof prop !== 'string') return undefined;
                  if (!allowed[prop]) return undefined;
                  if (wrapped[prop]) return wrapped[prop];
                  var modConsts = constants[prop] || null;
                  var failed = failures[prop];
                  var modAsync = asyncMethods[prop] || null;
                  var base = target[prop];
                  if (!base) return undefined;
                  var methodCache = {};
                  wrapped[prop] = new Proxy(base, {
                    get: function(t, k) {
                      if (typeof k !== 'string') return undefined;
                      if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, k)) {
                        return modConsts[k];
                      }
                      // Reuse the normal sync error bridge for a failed constant read.
                      if (failed && failed.indexOf(k) >= 0) return __bn.invokeModule(prop, k, []);
                      if (modAsync && modAsync[k]) {
                        if (!methodCache[k]) {
                          var orig = t[k];
                          methodCache[k] = function() {
                            try {
                              var r = orig.apply(t, arguments);
                              if (r && typeof r.then === 'function') return r;
                              return Promise.resolve(r);
                            } catch (e) {
                              return Promise.reject(e);
                            }
                          };
                        }
                        return methodCache[k];
                      }
                      return t[k];
                    },
                    has: function(_, k) {
                      return typeof k === 'string';
                    }
                  });
                  return wrapped[prop];
                },
                has: function(target, prop) {
                  if (prop === '${'$'}views') return true;
                  return typeof prop === 'string' && !!allowed[prop];
                },
                ownKeys: function() { return Object.keys(allowed); },
                getOwnPropertyDescriptor: function(_, prop) {
                  if (prop === '${'$'}views' || (typeof prop === 'string' && allowed[prop])) {
                    return { enumerable: true, configurable: true, value: true };
                  }
                  return undefined;
                }
              });
            })();
        """.trimIndent()
        withDeferredListSync { nativeEvalScript(handle, shim, "bake_native_modules_shim.js") }
    }

    private fun startHermesIfNeeded() {
        if (hermesStarted || hermesStarting) return
        val h = nativeHandle
        val hbc = pendingHbc
        if (h == 0L || hbc == null) return
        hermesStarting = true
        pendingHbc = null

        queuePreEvalBootstrap(h)

        val viewsBefore = host.viewsCreated
        val pssBeforeKb = if (measureHermesPss) Debug.getPss() else -1L
        val tStart = SystemClock.uptimeMillis()
        Log.i(TAG, "hermesStart=$tStart")
        Log.d("BakeNative", "hermes: creating VM")

        val res = withDeferredListSync { nativeStartHermesAndHydrate(h, hbc, viewportWDp, viewportHDp, density) }
        hermesStarted = true
        hermesStarting = false
        // Drain any worker events queued during initial bundle evaluation before hermesStarted flipped.
        withDeferredListSync { nativeDrainWorkerEvents(h) }
        // Seed visualViewport dedupe baseline from the exact initial viewport passed to Hermes so
        // hydration does not emit a redundant initial resize event.
        lastVvWidthDp = viewportWDp
        lastVvHeightDp = viewportHDp
        lastVvPageLeftDp = pageScrollView.scrollX.toFloat() / density
        lastVvPageTopDp = pageScrollView.scrollY.toFloat() / density
        val tEnd = SystemClock.uptimeMillis()
        val pssAfterKb = if (measureHermesPss) Debug.getPss() else -1L

        val hermesCreateMs = (res?.getOrNull(0) ?: 0L) / 1000.0
        val evalMs = (res?.getOrNull(1) ?: 0L) / 1000.0
        val adoptedNodes = res?.getOrNull(2) ?: 0L
        val viewsCreatedOnAdopt = host.viewsCreated - viewsBefore
        lastViewsCreatedOnAdopt = viewsCreatedOnAdopt
        metrics = metrics.copy(
            viewsCreatedOnAdopt = viewsCreatedOnAdopt,
            adoptedNodes = adoptedNodes,
            hermesCreateMs = hermesCreateMs,
            evalMs = evalMs,
            prefetchesStarted = host.prefetchStore.startedCount,
            prefetchesClaimed = host.prefetchStore.claimedCount,
        )
        host.prefetchStore.scheduleGraceCleanup(3_000L)
        onMetricsUpdated?.invoke(metrics)
        onAfterNativeMutation()
        notifyJsViewportChange()
        if (isAttachedToWindow && windowVisibility != View.VISIBLE) {
            updateVisibility("hidden")
        }
        flushPendingHostEvents()
        replayPendingPreHermesEvents()
        emitVisualViewportIfChanged()
        noteDevShown("hydrated")

        val pssSuffix = if (measureHermesPss) {
            " pssBeforeHermesKb=$pssBeforeKb pssAfterHydrateKb=$pssAfterKb pssHermesDeltaKb=${pssAfterKb - pssBeforeKb}"
        } else {
            ""
        }
        Log.i(
            TAG,
            "bundleLoaded=${tStart + hermesCreateMs.toLong()} hydrated=$tEnd hermesCreateMs=$hermesCreateMs evalMs=$evalMs adoptedNodes=$adoptedNodes viewsCreatedOnAdopt=$viewsCreatedOnAdopt$pssSuffix"
        )
    }

    private var lastSyncedPageBg: Int = 0

    private fun onAfterNativeMutation() {
        scheduleMotionFrameIfNeeded()
        updateFitsContentIfNeeded()
        syncSystemBarsToPageBackground()
        if (host.headerViewCount > 0 || activeHeader != null) {
            syncHeaderChrome()
        }
        if (host.tabBarViewCount > 0 || pinnedTabBar != null) {
            syncPinnedTabBar()
        }
        syncOverlayAndScrollLock()
        if (host.backdropBlurViews.isNotEmpty()) {
            backdropBlurDirty = true
            invalidate()
        }
    }

    private var backdropBlurDirty: Boolean = false
    private var capturingBackdropBlur: Boolean = false

    private fun refreshActiveBackdropBlurs() {
        if (capturingBackdropBlur || host.backdropBlurViews.isEmpty()) return
        capturingBackdropBlur = true
        try {
            val isDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
            val fallbackBg = when {
                ((lastSyncedPageBg ushr 24) and 0xFF) > 0 -> lastSyncedPageBg
                else -> if (isDark) Color.BLACK else Color.WHITE
            }
            val snapshot = host.backdropBlurViews.toList()
            for (bv in snapshot) {
                if (!bv.isAttachedToWindow) continue
                refreshBackdropBlur(
                    target = bv,
                    snapshotRoot = pageScrollView,
                    fallbackBgArgb = fallbackBg,
                    density = density,
                    blurFn = ::nativeBlurBackdropMirror,
                )
            }
        } finally {
            capturingBackdropBlur = false
        }
    }

    private fun notifyJsViewportChange() {
        val h = nativeHandle
        if (!hermesStarted || h == 0L || viewportWDp <= 0f || viewportHDp <= 0f) return
        withDeferredListSync { nativeDispatchEvent(h, 0L, "resize", 0.0, null) }
        onAfterNativeMutation()
    }

    private fun detectOpaquePageBackground(group: ViewGroup, depth: Int = 0, offsetY: Int = 0): Int? {
        if (depth > 2 || width <= 0 || height <= 0) return null
        val minW = width * 0.9f
        val minH = height * 0.75f
        val maxTopPx = 16f * density
        for (i in 0 until group.childCount) {
            val child = group.getChildAt(i)
            if (child.visibility != VISIBLE || child.alpha <= 0.01f) continue
            val childTopInScroll = offsetY + child.top
            if (childTopInScroll > maxTopPx) continue
            if (child is BakeView && child.width >= minW && child.height >= minH) {
                val bg = child.currentBackgroundArgb()
                if (bg != null && ((bg ushr 24) and 0xFF) > 128) {
                    return bg
                }
            }
            if (child is ViewGroup && child.width >= minW && child.height >= minH) {
                val nested = detectOpaquePageBackground(child, depth + 1, childTopInScroll)
                if (nested != null) return nested
            }
        }
        return null
    }

    private fun hostActivity(): Activity? {
        var ctx = context
        while (ctx is ContextWrapper) {
            if (ctx is Activity) return ctx
            ctx = ctx.baseContext
        }
        return null
    }

    private fun hasHostActionBar(act: Activity): Boolean {
        if (act.actionBar?.isShowing == true) return true
        return runCatching {
            val ab = act.javaClass.getMethod("getSupportActionBar").invoke(act) ?: return@runCatching false
            ab.javaClass.getMethod("isShowing").invoke(ab) == true
        }.getOrDefault(false)
    }

    private fun restoreWindowChrome() {
        val saved = savedWindowChrome ?: return
        savedWindowChrome = null
        lastSyncedWindowChromeBg = 0
        val win = saved.window.get() ?: return
        if (saved.decorBackgroundColor != null) {
            win.decorView.background = ColorDrawable(saved.decorBackgroundColor)
        } else {
            win.decorView.background = saved.decorBackground
        }
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 35) {
            win.statusBarColor = saved.statusBarColor
            win.navigationBarColor = saved.navigationBarColor
        }
        if (Build.VERSION.SDK_INT >= 30 && saved.hasSystemBarsAppearance) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            win.insetsController?.setSystemBarsAppearance(saved.systemBarsAppearance and mask, mask)
        }
    }

    internal fun syncSystemBarsToPageBackground(overrideBg: Int? = null) {
        if (fitsContent) return
        val bg = overrideBg ?: run {
            val h = nativeHandle
            val rootBg = if (h != 0L) nativeRootBgArgb(h) else 0
            if (((rootBg ushr 24) and 0xFF) > 128) {
                rootBg
            } else {
                detectOpaquePageBackground(pageScrollView)
                    ?: if (((rootBg ushr 24) and 0xFF) > 0) rootBg else null
                    // Nothing the page paints: Chromium's canvas (white unless the page opts into
                    // a dark color-scheme), never the system's dark background.
                    ?: if (h != 0L) nativeCanvasArgb(h) else null
            }
        } ?: return
        if (bg != lastSyncedPageBg) {
            lastSyncedPageBg = bg
            setBackgroundColor(bg)
            pageScrollView.setBackgroundColor(bg)
        }
        if (!syncsHostWindowChrome || !isAttachedToWindow) return
        val act = hostActivity() ?: return
        if (hasHostActionBar(act)) return
        if (bg == lastSyncedWindowChromeBg && savedWindowChrome != null) return
        val win = act.window ?: return
        if (savedWindowChrome == null) {
            val controller = if (Build.VERSION.SDK_INT >= 30) win.insetsController else null
            val existingBg = win.decorView.background
            @Suppress("DEPRECATION")
            savedWindowChrome = SavedWindowChromeState(
                window = WeakReference(win),
                decorBackground = existingBg,
                decorBackgroundColor = (existingBg as? ColorDrawable)?.color,
                statusBarColor = win.statusBarColor,
                navigationBarColor = win.navigationBarColor,
                systemBarsAppearance = if (Build.VERSION.SDK_INT >= 30 && controller != null) {
                    controller.systemBarsAppearance
                } else {
                    0
                },
                hasSystemBarsAppearance = Build.VERSION.SDK_INT >= 30 && controller != null,
            )
        }
        lastSyncedWindowChromeBg = bg
        val r = Color.red(bg)
        val g = Color.green(bg)
        val b = Color.blue(bg)
        val isDark = (0.2126 * r + 0.7152 * g + 0.0722 * b) < 128.0
        // Preserve the existing DecorView background alpha (and drawable instance when possible):
        // Android's Activity Transition framework sets decorView.background.alpha = 0 while an
        // enter/shared-element transition is postponed and fades it 0 -> 255 on start. Replacing
        // it with an opaque alpha=255 ColorDrawable snaps the window opaque before the zoom begins.
        val existingDecorBg = win.decorView.background
        val preservedAlpha = existingDecorBg?.alpha ?: 255
        if (existingDecorBg is ColorDrawable) {
            existingDecorBg.mutate()
            existingDecorBg.color = bg
            if (preservedAlpha != 255) existingDecorBg.alpha = preservedAlpha
        } else {
            win.decorView.background = ColorDrawable(bg).apply {
                if (preservedAlpha != 255) alpha = preservedAlpha
            }
        }
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 35) {
            win.statusBarColor = bg
            win.navigationBarColor = bg
        }
        if (Build.VERSION.SDK_INT >= 30) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            val flags = if (isDark) 0 else mask
            win.insetsController?.setSystemBarsAppearance(flags, mask)
        }
    }

    private fun syncOverlayAndScrollLock() {
        if (syncingOverlay) return
        syncingOverlay = true
        try {
            val h = nativeHandle
            val locked = fitsContent || (h != 0L && nativeRootScrollLocked(h))
            pageScrollView.scrollLocked = locked
            val hasModal = h != 0L && nativeHasModal(h)
            val topModal = if (hasModal) nativeTopModalView(h) else null
            val backdropArgb = if (h != 0L) nativeOverlayBackdropArgb(h) else 0
            lastOverlayBackdropArgb = backdropArgb
            if (hasModal && topModal != null) {
                dismissSheetDialog(notifyJs = false)
                scrimView.update(0, null)
                removeDecorOuterScrim()
                presentOrUpdateModalDialog(topModal, backdropArgb)
                return
            }
            if (modalDialog != null || hoistedModalView != null) {
                dismissModalDialog(clearNativeViewport = h != 0L)
            }
            val openSheet = if (h != 0L) nativeOpenSheetView(h) else null
            if (openSheet != null) {
                scrimView.update(0, null)
                removeDecorOuterScrim()
                presentOrUpdateSheetDialog(openSheet)
                return
            }
            if (sheetDialog != null || hoistedSheetView != null) {
                dismissSheetDialog(notifyJs = false)
            }
            val topOverlay = if (h != 0L && ((backdropArgb ushr 24) and 0xFF) != 0) {
                nativeTopOverlayView(h)
            } else {
                null
            }
            scrimView.update(backdropArgb, topOverlay)
            syncDecorOuterScrim(backdropArgb)
        } finally {
            syncingOverlay = false
        }
    }

    private fun scheduleDecorOuterScrimSync() {
        if (decorOuterScrimSyncPosted) return
        decorOuterScrimSyncPosted = true
        post {
            decorOuterScrimSyncPosted = false
            syncDecorOuterScrim(lastOverlayBackdropArgb)
        }
    }

    private fun removeDecorOuterScrim() {
        val outer = decorOuterScrimView ?: return
        decorOuterScrimView = null
        outer.onOuterBandTap = null
        outer.update(0, 0, 0, 0, 0, onTap = null)
        val parent = outer.parent as? ViewGroup ?: return
        if (parent.isInLayout || isDispatchingDraw || capturingBackdropBlur) {
            parent.post {
                if (outer !== decorOuterScrimView && outer.parent === parent) {
                    parent.removeView(outer)
                }
            }
        } else {
            parent.removeView(outer)
        }
    }

    /** The band below the page (decor px, `bottomBandBelow`) that the open popover carries its
     *  opaque background through, and that background: the popover, or the first box down its
     *  single-child chain that paints one, when it sits on the page's bottom edge (a bottom sheet). */
    private fun bottomSheetBand(decor: View, rootL: Int, rootR: Int, rootB: Int): Pair<IntArray, Int>? {
        val h = nativeHandle
        if (h == 0L) return null
        var v: View? = nativeTopOverlayView(h) ?: return null
        val decorLoc = IntArray(2)
        val loc = IntArray(2)
        decor.getLocationInWindow(decorLoc)
        var depth = 0
        while (v != null && depth < 4) {
            val bg = (v as? BakeView)?.currentBackgroundArgb()
            if (bg != null && ((bg ushr 24) and 0xFF) == 0xFF && v.width > 0 && v.height > 0) {
                v.getLocationInWindow(loc)
                val l = loc[0] - decorLoc[0]
                val b = loc[1] - decorLoc[1] + v.height
                val band = bottomBandBelow(rootL, rootR, rootB, decor.height, l, l + v.width, b) ?: return null
                return band to bg
            }
            v = (v as? ViewGroup)?.takeIf { it.childCount == 1 }?.getChildAt(0)
            depth++
        }
        return null
    }

    private fun synthesizeTapOnFixedScrim(target: View) {
        if (!target.isAttachedToWindow || target.visibility != VISIBLE) return
        val tx = if (target.width > 2) 1f else 0f
        val ty = if (target.height > 2) 1f else 0f
        val now = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, tx, ty, 0)
        val up = MotionEvent.obtain(now, now + 16L, MotionEvent.ACTION_UP, tx, ty, 0)
        try {
            val handledDown = target.dispatchTouchEvent(down)
            val handledUp = if (target.isAttachedToWindow) target.dispatchTouchEvent(up) else handledDown
            if (!handledDown && !handledUp) {
                if (target.isClickable) {
                    target.performClick()
                } else {
                    pageScrollView.dispatchTouchEvent(down)
                    if (pageScrollView.isAttachedToWindow) {
                        pageScrollView.dispatchTouchEvent(up)
                    }
                }
            }
        } finally {
            down.recycle()
            up.recycle()
        }
    }

    private fun syncDecorOuterScrim(backdropArgb: Int, motionActive: Boolean? = null) {
        if (fitsContent || modalDialog != null || sheetDialog != null ||
            !isAttachedToWindow || width <= 0 || height <= 0
        ) {
            removeDecorOuterScrim()
            return
        }
        val popoverActive = ((backdropArgb ushr 24) and 0xFF) != 0 && scrimView.visibility == VISIBLE
        val scrimArgb: Int
        val onTap: () -> Unit
        if (popoverActive) {
            scrimArgb = backdropArgb
            onTap = { dismissTopOverlayFromScrim() }
        } else {
            val h = nativeHandle
            val allowFadingZero = motionActive ?: (h != 0L && nativeHasActiveMotion(h))
            val vpW = pageScrollView.width.takeIf { it > 0 } ?: width
            val vpH = pageScrollView.height.takeIf { it > 0 } ?: height
            val fixedMatch = findFixedFullViewportScrim(
                pageScrollView,
                vpW,
                vpH,
                allowZeroAlpha = allowFadingZero,
            )
            if (fixedMatch == null) {
                removeDecorOuterScrim()
                return
            }
            scrimArgb = fixedMatch.argb
            val fixedTarget = fixedMatch.view
            onTap = { synthesizeTapOnFixedScrim(fixedTarget) }
        }
        val decor = hostActivity()?.window?.decorView as? ViewGroup
        if (decor == null || decor.width <= 0 || decor.height <= 0) {
            removeDecorOuterScrim()
            return
        }
        val decorLoc = IntArray(2)
        val rootLoc = IntArray(2)
        decor.getLocationInWindow(decorLoc)
        getLocationInWindow(rootLoc)
        val rl = rootLoc[0] - decorLoc[0]
        val rt = rootLoc[1] - decorLoc[1]
        val rr = rl + width
        val rb = rt + height
        if (rl <= 0 && rt <= 0 && rr >= decor.width && rb >= decor.height) {
            removeDecorOuterScrim()
            return
        }
        val outer = decorOuterScrimView ?: BakeDecorOuterScrimView(decor.context).also { v ->
            v.translationZ = 1000f * density
            v.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            decorOuterScrimView = v
        }
        val sheet = if (popoverActive) bottomSheetBand(decor, rl, rr, rb) else null
        outer.update(scrimArgb, rl, rt, rr, rb, sheet?.first, sheet?.second ?: 0, onTap)
        val needsAttach = outer.parent !== decor
        val needsReorder = !needsAttach && decor.getChildAt(decor.childCount - 1) !== outer
        if (needsAttach || needsReorder) {
            if (decor.isInLayout || isDispatchingDraw || capturingBackdropBlur) {
                scheduleDecorOuterScrimSync()
                return
            }
            if (needsAttach) {
                (outer.parent as? ViewGroup)?.removeView(outer)
                decor.addView(
                    outer,
                    ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
            if (decor.getChildAt(decor.childCount - 1) !== outer) {
                outer.bringToFront()
            }
        }
    }

    private fun extractSafeAreaInsetsPx(insets: WindowInsets?): IntArray {
        if (insets == null) return intArrayOf(0, 0, 0, 0)
        if (Build.VERSION.SDK_INT >= 30) {
            val ins = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            return intArrayOf(ins.top, ins.right, ins.bottom, ins.left)
        }
        @Suppress("DEPRECATION")
        val cutout = insets.displayCutout
        @Suppress("DEPRECATION")
        val top = max(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
        @Suppress("DEPRECATION")
        val right = max(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
        @Suppress("DEPRECATION")
        val bottom = max(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
        @Suppress("DEPRECATION")
        val left = max(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
        return intArrayOf(top, right, bottom, left)
    }

    private fun updateModalViewport(
        wPx: Int,
        hPx: Int,
        insets: WindowInsets?,
        forceSyncCommit: Boolean = false,
    ) {
        val h = nativeHandle
        if (h == 0L || wPx <= 0 || hPx <= 0) return
        val wDp = wPx.toFloat() / density
        val hDp = hPx.toFloat() / density
        val insPx = when {
            insets != null -> extractSafeAreaInsetsPx(insets)
            else -> hostActivity()?.window?.decorView?.rootWindowInsets?.let(::extractSafeAreaInsetsPx)
                ?: intArrayOf(windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx)
        }
        val topDp = insPx[0].toFloat() / density
        val rightDp = insPx[1].toFloat() / density
        val bottomDp = insPx[2].toFloat() / density
        val leftDp = insPx[3].toFloat() / density
        if (wDp == lastModalVpW && hDp == lastModalVpH &&
            topDp == lastModalInsetTop && rightDp == lastModalInsetRight &&
            bottomDp == lastModalInsetBottom && leftDp == lastModalInsetLeft
        ) {
            return
        }
        lastModalVpW = wDp
        lastModalVpH = hDp
        lastModalInsetTop = topDp
        lastModalInsetRight = rightDp
        lastModalInsetBottom = bottomDp
        lastModalInsetLeft = leftDp
        nativeSetModalViewport(h, wDp, hDp, topDp, rightDp, bottomDp, leftDp)
        if (viewportWDp > 0f && viewportHDp > 0f) {
            val commit = {
                val cur = nativeHandle
                if (cur != 0L && viewportWDp > 0f && viewportHDp > 0f) {
                    withDeferredListSync { nativeCommit(cur, viewportWDp, viewportHDp, density) }
                    onAfterNativeMutation()
                }
            }
            if (syncingOverlay && !forceSyncCommit) {
                post { commit() }
            } else {
                commit()
            }
        }
    }

    private fun restoreHoistedModalView() {
        val modalView = hoistedModalView
        val container = modalContainer
        val origParent = hoistedModalOrigParent
        val origIndex = hoistedModalOrigIndex
        hoistedModalView = null
        hoistedModalOrigParent = null
        hoistedModalOrigIndex = -1
        if (modalView != null && container != null && modalView.parent === container) {
            container.removeView(modalView)
            if (origParent != null && modalView.parent == null) {
                val safeIdx = origIndex.coerceIn(0, origParent.childCount)
                origParent.addView(modalView, safeIdx)
                (modalView as? BakeView)?.reapplyLastFrame()
            }
        }
    }

    private fun presentOrUpdateModalDialog(topModal: View, backdropArgb: Int) {
        (topModal as? BakeModalView)?.lightDismissEnabled = false
        val act = hostActivity()
        if (act == null || act.isFinishing || act.isDestroyed) {
            return
        }
        var dlg = modalDialog
        var container = modalContainer
        var backdrop = modalBackdropView
        if (dlg == null || !dlg.isShowing || container == null || backdrop == null) {
            val newBackdrop = View(act).apply {
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                )
            }
            val newContainer = object : FrameLayout(act) {
                override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
                    val w = right - left
                    val h = bottom - top
                    newBackdrop.layout(0, 0, w, h)
                    (hoistedModalView as? BakeView)?.reapplyLastFrame()
                }
            }.apply {
                clipChildren = false
                clipToPadding = false
                addView(newBackdrop)
                var lastModalInsets: WindowInsets? = null
                setOnApplyWindowInsetsListener { v, insets ->
                    lastModalInsets = insets
                    val wPx = if (v.width > 0) v.width else act.window?.decorView?.width ?: width
                    val hPx = if (v.height > 0) v.height else act.window?.decorView?.height ?: height
                    updateModalViewport(wPx, hPx, insets)
                    applyImeWindowInsets(insets)
                    insets
                }
                if (Build.VERSION.SDK_INT >= 30) {
                    setWindowInsetsAnimationCallback(createImeWindowInsetsAnimationCallback())
                }
                addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
                    updateModalViewport(v.width, v.height, v.rootWindowInsets ?: lastModalInsets)
                }
            }
            val newDialog = object : Dialog(act, android.R.style.Theme_Translucent_NoTitleBar) {
                @Suppress("DEPRECATION")
                override fun onBackPressed() {
                    handleBackPress()
                }

                override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                    val handled = super.dispatchKeyEvent(event)
                    if (!handled && dismissSoftKeyboardOnEscape(event, window?.decorView)) return true
                    return handled
                }
            }.apply {
                requestWindowFeature(Window.FEATURE_NO_TITLE)
                setContentView(newContainer)
                setCancelable(false)
                setCanceledOnTouchOutside(false)
                if (Build.VERSION.SDK_INT >= 33) {
                    onBackInvokedDispatcher.registerOnBackInvokedCallback(
                        android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    ) {
                        handleBackPress()
                    }
                } else {
                    setOnKeyListener { _, keyCode, event ->
                        if (keyCode == KeyEvent.KEYCODE_BACK) {
                            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
                                handleBackPress()
                            }
                            true
                        } else {
                            false
                        }
                    }
                }
                window?.let { win ->
                    win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                    win.setLayout(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    win.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                    win.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
                    @Suppress("DEPRECATION")
                    if (Build.VERSION.SDK_INT < 35) {
                        win.statusBarColor = Color.TRANSPARENT
                        win.navigationBarColor = Color.TRANSPARENT
                    }
                    if (Build.VERSION.SDK_INT >= 30) {
                        @Suppress("DEPRECATION")
                        win.setDecorFitsSystemWindows(false)
                    } else {
                        @Suppress("DEPRECATION")
                        win.decorView.systemUiVisibility =
                            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    }
                    win.attributes = win.attributes.apply {
                        layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) {
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                        } else {
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        }
                    }
                }
            }
            modalDialog = newDialog
            modalContainer = newContainer
            modalBackdropView = newBackdrop
            dlg = newDialog
            container = newContainer
            backdrop = newBackdrop
            val decor = act.window?.decorView
            val seedW = if (decor != null && decor.width > 0) decor.width else width
            val seedH = if (decor != null && decor.height > 0) decor.height else height
            if (seedW > 0 && seedH > 0) {
                updateModalViewport(seedW, seedH, decor?.rootWindowInsets, forceSyncCommit = true)
            }
            newDialog.show()
            newContainer.requestApplyInsets()
        }
        backdrop.setBackgroundColor(backdropArgb)
        if (hoistedModalView !== topModal) {
            restoreHoistedModalView()
            val prevParent = topModal.parent as? ViewGroup
            val prevIdx = prevParent?.indexOfChild(topModal) ?: -1
            prevParent?.removeView(topModal)
            hoistedModalView = topModal
            hoistedModalOrigParent = prevParent
            hoistedModalOrigIndex = prevIdx
            container.addView(topModal)
        }
        (topModal as? BakeView)?.reapplyLastFrame()
    }

    private fun dismissModalDialog(clearNativeViewport: Boolean) {
        restoreHoistedModalView()
        val dlg = modalDialog
        modalDialog = null
        modalContainer = null
        modalBackdropView = null
        lastModalVpW = 0f
        lastModalVpH = 0f
        lastModalInsetTop = 0f
        lastModalInsetRight = 0f
        lastModalInsetBottom = 0f
        lastModalInsetLeft = 0f
        if (dlg != null) {
            runCatching { if (dlg.isShowing) dlg.dismiss() }
        }
        if (clearNativeViewport) {
            val h = nativeHandle
            if (h != 0L) {
                nativeClearModalViewport(h)
            }
        }
    }

    private fun restoreHoistedSheetView(): View? {
        val sheetView = hoistedSheetView
        val container = sheetContainer
        val origParent = hoistedSheetOrigParent
        val origIndex = hoistedSheetOrigIndex
        val origTx = hoistedSheetOrigTx
        val origTy = hoistedSheetOrigTy
        hoistedSheetView = null
        hoistedSheetOrigParent = null
        hoistedSheetOrigIndex = -1
        if (sheetView != null && container != null && sheetView.parent === container) {
            container.removeView(sheetView)
            sheetView.translationX = origTx
            sheetView.translationY = origTy
            if (origParent != null && sheetView.parent == null) {
                val safeIdx = origIndex.coerceIn(0, origParent.childCount)
                origParent.addView(sheetView, safeIdx)
                (sheetView as? BakeView)?.reapplyLastFrame()
            }
        }
        return sheetView
    }

    private fun presentOrUpdateSheetDialog(sheetView: View) {
        (sheetView as? BakeModalView)?.lightDismissEnabled = false
        val act = hostActivity()
        if (act == null || act.isFinishing || act.isDestroyed) {
            return
        }
        var dlg = sheetDialog
        var container = sheetContainer
        if (dlg == null || !dlg.isShowing || container == null) {
            val newContainer = object : FrameLayout(act) {
                override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                    val w = MeasureSpec.getSize(widthMeasureSpec)
                    val sv = hoistedSheetView
                    val desiredH = when (sv) {
                        is BakeView -> sv.frameHeightPx()
                        else -> sv?.measuredHeight ?: 0
                    }.coerceAtLeast(1)
                    val maxH = MeasureSpec.getSize(heightMeasureSpec)
                    val h = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED || maxH <= 0) {
                        desiredH
                    } else {
                        desiredH.coerceAtMost(maxH)
                    }
                    setMeasuredDimension(w, h)
                }

                override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
                    val sv = hoistedSheetView ?: return
                    val w = right - left
                    val h = bottom - top
                    sv.layout(0, 0, w, h)
                }
            }.apply {
                clipChildren = false
                clipToPadding = false
            }
            val newDialog = Dialog(act).apply {
                requestWindowFeature(Window.FEATURE_NO_TITLE)
                setContentView(newContainer)
                setCancelable(true)
                setCanceledOnTouchOutside(true)
                setOnDismissListener {
                    val wasProgrammatic = programmaticSheetDismiss
                    val dismissedView = restoreHoistedSheetView()
                    if (sheetDialog === this) {
                        sheetDialog = null
                        sheetContainer = null
                    }
                    if (!wasProgrammatic && dismissedView != null) {
                        host.dispatchDialogDismissForView(dismissedView)
                    }
                }
                window?.let { win ->
                    win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                    win.setGravity(Gravity.BOTTOM)
                    win.setLayout(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                    )
                    win.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                }
            }
            sheetDialog = newDialog
            sheetContainer = newContainer
            dlg = newDialog
            container = newContainer
        }
        if (hoistedSheetView !== sheetView) {
            restoreHoistedSheetView()
            val prevParent = sheetView.parent as? ViewGroup
            val prevIdx = prevParent?.indexOfChild(sheetView) ?: -1
            prevParent?.removeView(sheetView)
            hoistedSheetView = sheetView
            hoistedSheetOrigParent = prevParent
            hoistedSheetOrigIndex = prevIdx
            hoistedSheetOrigTx = sheetView.translationX
            hoistedSheetOrigTy = sheetView.translationY
            sheetView.translationX = 0f
            sheetView.translationY = 0f
            container.addView(sheetView)
        }
        if (!dlg.isShowing) {
            dlg.show()
            dlg.window?.setLayout(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        container.requestLayout()
    }

    private fun dismissSheetDialog(notifyJs: Boolean) {
        val dlg = sheetDialog
        if (dlg == null) {
            val v = restoreHoistedSheetView()
            sheetContainer = null
            if (notifyJs && v != null) host.dispatchDialogDismissForView(v)
            return
        }
        val prevFlag = programmaticSheetDismiss
        programmaticSheetDismiss = !notifyJs
        try {
            val v = restoreHoistedSheetView()
            sheetDialog = null
            sheetContainer = null
            runCatching { if (dlg.isShowing) dlg.dismiss() }
            if (notifyJs && v != null) host.dispatchDialogDismissForView(v)
        } finally {
            programmaticSheetDismiss = prevFlag
        }
    }

    private fun dismissTopOverlayFromScrim() {
        val h = nativeHandle
        if (h == 0L || nativeTopOverlayIsModal(h)) return
        val topView = nativeTopOverlayView(h)
        if (nativeDismissTopOverlay(h)) overlayDismissed(h, topView)
    }

    /** After the top overlay (drawn by `topView`) closed: the page hears it, and the screen commits. */
    private fun overlayDismissed(h: Long, topView: View?) {
        val dispatchedToView = if (topView != null) host.dispatchDismissForView(topView) else false
        if (!dispatchedToView) {
            withDeferredListSync { nativeDispatchEvent(h, 0L, "closerequest", 0.0, null) }
        }
        if (viewportWDp > 0f && viewportHDp > 0f) {
            withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
        }
        onAfterNativeMutation()
    }

    // A tap through the page closes the top auto popover it lands outside of (see BakeLightDismiss).
    /** Whether a popover the current press may light-dismiss was open when it began. */
    private var tapDownOverPopover = false

    private val lightDismiss = BakeLightDismiss(
        openPopover = {
            val h = nativeHandle
            if (h == 0L || scrimView.visibility == VISIBLE || modalDialog != null || sheetDialog != null ||
                nativeTopOverlayIsModal(h)
            ) {
                null
            } else {
                nativeTopOverlayView(h)
            }
        },
        dismissAt = { xDp, yDp -> nativeLightDismissAt(nativeHandle, xDp, yDp) },
        dismissed = { topView -> overlayDismissed(nativeHandle, topView) },
    )

    private fun findHeaderView(group: ViewGroup, depth: Int = 0): BakeHeaderView? {
        if (depth > 4) return null
        for (i in 0 until group.childCount) {
            val c = group.getChildAt(i)
            if (c is BakeHeaderView && !c.pinnedToRoot) return c
            if (c is ViewGroup) {
                val found = findHeaderView(c, depth + 1)
                if (found != null) return found
            }
        }
        return null
    }

    internal fun showScreenHeader(page: View?) {
        headerPage = page
        syncHeaderChrome()
    }

    private fun dispatchHeaderAction(itemId: String) {
        activeHeader?.let { host.dispatchHeaderItemPress(it, itemId) }
    }

    private fun hostBar(): BakeHostHeaderBar? {
        if (!hostHeaderLooked) {
            hostHeaderLooked = true
            hostHeaderBar = if (headerInHostBar && !isContainerMounted) {
                BakeHostHeaderBar.find(this, hostToolbar, ::dispatchHeaderAction)
            } else {
                null
            }
        }
        return hostHeaderBar
    }

    internal fun syncPageHeader(container: BakePageContainer, page: View, canPop: Boolean) {
        container.onLayoutHostedTabBar = {
            if (width > 0 && height > 0) layoutHostedTabBar(width, height)
        }
        val hdr = if (!fitsContent && page is ViewGroup) findHeaderView(page) else null
        val bar = if (hdr == null) null else hostBar()
        if (hdr != null && !hdr.isHiddenHeader && (bar == null || hdr.isTransparentHeader)) {
            val protectSafeArea = !fitsContent && !ignoresSafeArea
            val effLeftPx = if (protectSafeArea) windowSafeLeftPx else 0
            val effRightPx = if (protectSafeArea) windowSafeRightPx else 0
            val topInsetPx = (insetTopDp * density).roundToInt().coerceAtLeast(0)
            val headerTopPadPx = if (protectSafeArea) max(topInsetPx, windowSafeTopPx) else topInsetPx
            container.applyHeader(
                source = hdr,
                canPop = canPop,
                headerTopPadPx = headerTopPadPx,
                effLeftPx = effLeftPx,
                effRightPx = effRightPx,
                insetContentBelowHeader = !ignoresSafeArea,
                onItemPress = { itemId -> host.dispatchHeaderItemPress(hdr, itemId) },
                onBackPress = { screenStack?.popActive() },
            )
            val isActivePage = if (headerPage != null) {
                page === headerPage
            } else {
                screenStack?.activePageContainer() === container
            }
            if (pinnedHeader != null && isActivePage) {
                pinnedHeader?.let { removeView(it) }
                pinnedHeader = null
                activeHeader = hdr
                layoutRootChildren(width, height)
            }
        } else {
            container.clearHeader()
        }
    }

    private fun syncHeaderChrome() {
        if (host.headerViewCount <= 0 && activeHeader == null) return
        screenStack?.syncPageHeaders()
        val page = headerPage ?: pageScrollView
        val hdr = if (!fitsContent && page is ViewGroup) findHeaderView(page) else null
        activeHeader = hdr
        val bar = if (hdr == null) null else hostBar()
        if (hdr == null) {
            hostHeaderBar?.restore()
        } else {
            bar?.apply(
                present = true,
                hidden = hdr.isHiddenHeader,
                transparent = hdr.isTransparentHeader,
                titleText = hdr.headerTitleText,
                subtitleText = hdr.headerSubtitleText,
                tintColorStr = hdr.headerTintColorStr,
                leftItems = hdr.headerLeftItems,
                rightItems = hdr.headerRightItems,
            )
        }
        val hostedInFragment = resolveActivePageContainer()?.headerView != null
        // When a Fragment owns a BakePageContainer, its inline header animates with the page.
        // Fall back to the root overlay only for pages outside a Fragment container.
        if (!hostedInFragment && hdr != null && !hdr.isHiddenHeader && (bar == null || hdr.isTransparentHeader)) {
            val overlay = pinnedHeader ?: BakeHeaderView(context).also {
                it.pinnedToRoot = true
                it.setHeaderItemHandler(::dispatchHeaderAction)
                addView(it, indexOfChild(scrimView).takeIf { index -> index >= 0 } ?: childCount)
                pinnedHeader = it
            }
            overlay.applyHeaderPayload(hdr.lastPayload)
            overlay.setBackButton(screenStack?.canPop() == true || screenStack?.canExitHost() == true) { screenStack?.popActive() }
            overlay.elevation = 0f
        } else {
            pinnedHeader?.let { removeView(it) }
            pinnedHeader = null
        }
        layoutRootChildren(width, height)
        if (width > 0 && height > 0) {
            syncViewportForSize(width, height)
        }
    }

    private fun findVisibleTabBar(group: ViewGroup): BakeTabBarView? {
        for (i in 0 until group.childCount) {
            val c = group.getChildAt(i)
            if (c is BakeTabBarView) {
                if (c.visibility == VISIBLE) return c
                continue
            }
            if (c is ViewGroup) {
                val found = findVisibleTabBar(c)
                if (found != null) return found
            }
        }
        return null
    }

    internal fun selectFirstTab(): Boolean = pinnedTabBar?.selectFirstTab() == true

    internal fun setTabBarHostView(hostView: ViewGroup?) {
        val target = hostView?.takeIf { it !== this }
        val bar = pinnedTabBar
        val needsCleanup = bar != null && (host.tabBarViewCount <= 0 || bar.parent == null)
        if (!needsCleanup && tabBarHostView === target && (bar != null || host.tabBarViewCount <= 0)) {
            if (target != null && width > 0 && height > 0) {
                layoutHostedTabBar(width, height)
            }
            return
        }
        tabBarHostView = target
        syncPinnedTabBar()
    }

    private fun layoutHostedTabBar(w: Int, h: Int, forceLayout: Boolean = false) {
        val hostView = tabBarHostView ?: return
        val bar = pinnedTabBar ?: return
        if (fitsContent || w <= 0 || h <= 0 || bar.parent !== hostView || bar.visibility != VISIBLE) return
        val protectSafeArea = !ignoresSafeArea
        val effLeftPx = if (protectSafeArea) windowSafeLeftPx else 0
        val effRightPx = if (protectSafeArea) windowSafeRightPx else 0
        val bottomInsetPx = (insetBottomDp * density).roundToInt().coerceAtLeast(0)
        val tabBottomPadPx = if (protectSafeArea) max(bottomInsetPx, windowSafeBottomPx) else bottomInsetPx
        val baseH = if (bar.desiredHeightPx > 0) bar.desiredHeightPx else (80f * density).roundToInt()
        val tabH = (baseH + tabBottomPadPx).coerceAtMost(h)
        if (tabH <= 0) return

        var dx = 0
        var dy = 0
        var cursor: View? = hostView
        var reachedRoot = false
        while (cursor != null && cursor !== this) {
            dx += cursor.left
            dy += cursor.top
            val parentView = cursor.parent as? View ?: break
            if (parentView !== this) {
                dx -= parentView.scrollX
                dy -= parentView.scrollY
            }
            cursor = parentView
            if (cursor === this) reachedRoot = true
        }
        if (!reachedRoot) return

        val localL = -dx + hostView.scrollX
        val localT = (h - tabH) - dy + hostView.scrollY
        val localR = localL + w
        val localB = localT + tabH
        bar.applyPinnedFrame(localL, localT, localR, localB, tabBottomPadPx, effLeftPx, effRightPx, forceLayout = forceLayout)
    }

    private fun restoreUnpinnedTabBarAppearance(bar: BakeTabBarView) {
        bar.translationZ = 0f
        bar.outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
    }

    private fun syncPinnedTabBar() {
        if (host.tabBarViewCount <= 0 && pinnedTabBar == null) return
        if (fitsContent) {
            (tabBarHostView as? BakePageContainer)?.hostedTabBar = null
            tabBarHostView = null
            pinnedTabBar?.let { bar ->
                bar.interactive = true
                bar.pinnedToRoot = false
                restoreUnpinnedTabBarAppearance(bar)
                (bar.parent as? BakePageContainer)?.hostedTabBar = null
                (bar.parent as? ViewGroup)?.removeView(bar)
                pinnedTabBar = null
            }
            layoutRootChildren(width, height)
            return
        }
        val current = pinnedTabBar
        val hostView = tabBarHostView
        if (current != null && (host.tabBarViewCount <= 0 || current.parent == null)) {
            (current.parent as? BakePageContainer)?.let { if (it.hostedTabBar === current) it.hostedTabBar = null }
            (hostView as? BakePageContainer)?.let { if (it.hostedTabBar === current) it.hostedTabBar = null }
            if (host.tabBarViewCount <= 0) {
                (current.parent as? ViewGroup)?.removeView(current)
            }
            current.interactive = true
            current.pinnedToRoot = false
            restoreUnpinnedTabBarAppearance(current)
            pinnedTabBar = null
        }
        if (pinnedTabBar == null) {
            val found = findVisibleTabBar(pageScrollView)
            if (found != null) {
                found.pinnedToRoot = true
                pinnedTabBar = found
            }
        }
        var hostedReparented = false
        pinnedTabBar?.let { bar ->
            bar.pinnedToRoot = true
            if (hostView != null) {
                bar.interactive = false
                if (bar.parent !== hostView) {
                    (bar.parent as? BakePageContainer)?.hostedTabBar = null
                    (bar.parent as? ViewGroup)?.removeView(bar)
                    hostView.addView(bar)
                    hostedReparented = true
                }
                if (hostView is BakePageContainer) {
                    hostView.hostedTabBar = bar
                    hostView.onLayoutHostedTabBar = {
                        if (width > 0 && height > 0) layoutHostedTabBar(width, height)
                    }
                    if (bar.outlineProvider != null) bar.outlineProvider = null
                    val targetZ = max(hostView.page.z, BakeStickyHelper.stickyMinZPx(hostView)) + 32f * density
                    if (bar.translationZ != targetZ) bar.translationZ = targetZ
                }
                if (hostView.indexOfChild(bar) != hostView.childCount - 1) {
                    bar.bringToFront()
                }
            } else {
                bar.interactive = true
                if (bar.parent !== this) {
                    (bar.parent as? BakePageContainer)?.hostedTabBar = null
                    (bar.parent as? ViewGroup)?.removeView(bar)
                    restoreUnpinnedTabBarAppearance(bar)
                    val insertIdx = indexOfChild(scrimView).let { if (it >= 0) it else childCount }
                    addView(bar, insertIdx)
                }
            }
        }
        layoutRootChildren(width, height)
        if (width > 0 && height > 0) {
            syncViewportForSize(width, height)
            if (tabBarHostView != null) {
                layoutHostedTabBar(width, height, forceLayout = hostedReparented)
            }
        }
    }

    private fun layoutRootChildren(w: Int, h: Int) {
        if (w <= 0 || h <= 0) return
        val protectSafeArea = !fitsContent && !ignoresSafeArea
        val effLeftPx = if (protectSafeArea) windowSafeLeftPx else 0
        val effRightPx = if (protectSafeArea) windowSafeRightPx else 0

        val hdr = pinnedHeader
        val topInsetPx = (insetTopDp * density).roundToInt().coerceAtLeast(0)
        val headerVisible = !fitsContent && hdr != null && hdr.parent === this && hdr.visibility == VISIBLE
        val inlineHeaderVisible = !headerVisible && hasActiveInlineHeader()
        val effTopPx = if (protectSafeArea && !headerVisible && !inlineHeaderVisible) windowSafeTopPx else 0
        val headerTopPadPx = if (protectSafeArea) max(topInsetPx, windowSafeTopPx) else topInsetPx
        val headerTotalH = if (headerVisible) {
            val baseH = if (hdr.desiredHeightPx > 0) hdr.desiredHeightPx else (56f * density).roundToInt()
            hdr.setPadding(effLeftPx, headerTopPadPx, effRightPx, 0)
            (baseH + headerTopPadPx).coerceAtMost(h)
        } else {
            0
        }
        val scrollTop = if (!ignoresSafeArea && headerVisible && !hdr.isTransparentHeader) headerTotalH else effTopPx

        val bar = pinnedTabBar
        val bottomInsetPx = (insetBottomDp * density).roundToInt().coerceAtLeast(0)
        val tabVisible = !fitsContent && bar != null && bar.parent === this && bar.visibility == VISIBLE
        val hostedTabVisible = !fitsContent && bar != null && tabBarHostView != null && bar.parent === tabBarHostView && bar.visibility == VISIBLE
        val effBottomPx = if (protectSafeArea && !tabVisible && !hostedTabVisible) windowSafeBottomPx else 0
        val tabBottomPadPx = if (protectSafeArea) max(bottomInsetPx, windowSafeBottomPx) else bottomInsetPx
        val tabH = if (tabVisible) {
            val baseH = if (bar.desiredHeightPx > 0) bar.desiredHeightPx else (80f * density).roundToInt()
            (baseH + tabBottomPadPx).coerceAtMost(h - scrollTop)
        } else {
            0
        }
        val scrollRight = (w - effRightPx).coerceAtLeast(effLeftPx)
        val scrollBottom = if (!ignoresSafeArea && tabVisible) {
            (h - tabH).coerceAtLeast(scrollTop)
        } else {
            (h - effBottomPx).coerceAtLeast(scrollTop)
        }
        if (pageScrollView.left != effLeftPx || pageScrollView.top != scrollTop ||
            pageScrollView.right != scrollRight || pageScrollView.bottom != scrollBottom
        ) {
            pageScrollView.layout(effLeftPx, scrollTop, scrollRight, scrollBottom)
        }
        if (headerVisible && headerTotalH > 0) {
            hdr.applyPinnedFrame(0, 0, w, headerTotalH)
        }
        if (tabVisible && tabH > 0) {
            bar.applyPinnedFrame(0, h - tabH, w, h, tabBottomPadPx, effLeftPx, effRightPx)
        } else if (tabBarHostView != null) {
            layoutHostedTabBar(w, h)
        }
        if (scrimView.left != 0 || scrimView.top != 0 ||
            scrimView.right != w || scrimView.bottom != h
        ) {
            scrimView.layout(0, 0, w, h)
        }
    }

    private inner class BakeOverlayScrimView(context: Context) : View(context) {
        private var backdropArgb: Int = 0
        private var overlayView: View? = null
        private val tmpRect = RectF()
        private val tmpPath = Path()
        private val tmpRadii = FloatArray(8)
        private var downOutsideOverlay = false
        private val tap = BakeTapGesture(ViewConfiguration.get(context).scaledTouchSlop.toFloat())

        fun update(argb: Int, topOverlay: View?) {
            val visible = ((argb ushr 24) and 0xFF) != 0
            val changed = backdropArgb != argb || overlayView !== topOverlay ||
                (visibility == VISIBLE) != visible
            backdropArgb = argb
            overlayView = topOverlay
            visibility = if (visible) VISIBLE else GONE
            if (visible) {
                bringToFront()
                invalidate()
            } else if (changed) {
                invalidate()
            }
        }

        private fun computeRectInRoot(target: View, out: RectF): Boolean {
            if (target.visibility != VISIBLE || target.width <= 0 || target.height <= 0) return false
            var rx = 0f
            var ry = 0f
            var cur: View? = target
            val root: View = this@BakeNativeRootView
            while (cur != null && cur !== root) {
                rx += cur.x
                ry += cur.y
                val p = cur.parent as? View ?: return false
                rx -= p.scrollX
                ry -= p.scrollY
                cur = p
            }
            if (cur !== root) return false
            out.set(rx, ry, rx + target.width, ry + target.height)
            return true
        }

        private fun isFullViewportTransparentWrapper(v: View, rect: RectF): Boolean {
            if (v !is ViewGroup || v.childCount == 0 || width <= 0 || height <= 0) return false
            if (rect.width() < width * 0.95f || rect.height() < height * 0.95f) return false
            val bg = (v as? BakeView)?.currentBackgroundArgb()
            return bg == null || ((bg ushr 24) and 0xFF) == 0
        }

        private fun isInsideOverlay(x: Float, y: Float): Boolean {
            val top = overlayView ?: return false
            if (!computeRectInRoot(top, tmpRect)) return false
            if (isFullViewportTransparentWrapper(top, tmpRect)) {
                val vg = top as ViewGroup
                for (i in 0 until vg.childCount) {
                    val c = vg.getChildAt(i)
                    if (computeRectInRoot(c, tmpRect) && tmpRect.contains(x, y)) {
                        return true
                    }
                }
                return false
            }
            return tmpRect.contains(x, y)
        }

        private fun addCutoutPath(target: View, rect: RectF) {
            val bn = target as? BakeView
            if (bn != null && bn.copyCornerRadii(tmpRadii)) {
                tmpPath.addRoundRect(rect, tmpRadii, Path.Direction.CW)
            } else {
                tmpPath.addRect(rect, Path.Direction.CW)
            }
        }

        override fun onDraw(canvas: Canvas) {
            if (((backdropArgb ushr 24) and 0xFF) == 0) return
            val top = overlayView
            if (top != null && computeRectInRoot(top, tmpRect)) {
                tmpPath.reset()
                if (isFullViewportTransparentWrapper(top, tmpRect)) {
                    val vg = top as ViewGroup
                    for (i in 0 until vg.childCount) {
                        val c = vg.getChildAt(i)
                        if (computeRectInRoot(c, tmpRect)) {
                            addCutoutPath(c, tmpRect)
                        }
                    }
                } else {
                    addCutoutPath(top, tmpRect)
                }
                if (!tmpPath.isEmpty) {
                    val save = canvas.save()
                    if (Build.VERSION.SDK_INT >= 26) {
                        canvas.clipOutPath(tmpPath)
                    } else {
                        @Suppress("DEPRECATION")
                        canvas.clipPath(tmpPath, Region.Op.DIFFERENCE)
                    }
                    canvas.drawColor(backdropArgb)
                    canvas.restoreToCount(save)
                    return
                }
            }
            canvas.drawColor(backdropArgb)
        }

        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (visibility != VISIBLE) return false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    if (isInsideOverlay(event.x, event.y)) {
                        downOutsideOverlay = false
                        return false
                    }
                    downOutsideOverlay = true
                    tap.down(event.rawX, event.rawY)
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (downOutsideOverlay) tap.move(event.rawX, event.rawY)
                    return downOutsideOverlay
                }
                MotionEvent.ACTION_UP -> {
                    val wasOutside = downOutsideOverlay
                    downOutsideOverlay = false
                    // A tap on the scrim light-dismisses; a drag on it (a scroll attempt) does
                    // not: on the web a touch that travels past the slop is no click.
                    if (wasOutside && !isInsideOverlay(event.x, event.y) && !tap.move(event.rawX, event.rawY)) {
                        dismissTopOverlayFromScrim()
                    }
                    return wasOutside
                }
                MotionEvent.ACTION_CANCEL -> {
                    downOutsideOverlay = false
                    return true
                }
            }
            return false
        }
    }

    private fun scheduleMotionFrameIfNeeded() {
        val h = nativeHandle
        if (h == 0L || motionCallbackPosted) return
        if (nativeHasActiveMotion(h)) {
            motionCallbackPosted = true
            Choreographer.getInstance().postFrameCallback(motionFrameCallback)
        }
    }

    private fun updateFitsContentIfNeeded() {
        if (!fitsContent && onContentHeight == null) return
        val h = nativeHandle
        if (h == 0L) return
        val contentH = nativeContentHeight(h)
        if (contentH > 0f && abs(contentH - measuredContentHeightDp) >= 0.5f) {
            measuredContentHeightDp = contentH
            if (fitsContent) {
                requestLayout()
            }
            onContentHeight?.invoke(contentH)
        }
    }

    fun onTrimMemory() {
        val h = nativeHandle
        if (h != 0L) nativeTrimMemory(h)
    }

    override fun dispatchDraw(canvas: Canvas) {
        isDispatchingDraw = true
        try {
            if (backdropBlurDirty && !capturingBackdropBlur && host.backdropBlurViews.isNotEmpty()) {
                backdropBlurDirty = false
                refreshActiveBackdropBlurs()
            }
            super.dispatchDraw(canvas)
            if (!firstDrawLogged) {
                firstDrawLogged = true
                Log.i(TAG, "firstDraw=${SystemClock.uptimeMillis()}")
            }
        } finally {
            isDispatchingDraw = false
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val hMode = MeasureSpec.getMode(heightMeasureSpec)
        val hSize = MeasureSpec.getSize(heightMeasureSpec)
        val h = if (fitsContent && measuredContentHeightDp > 0f) {
            val desiredPx = (measuredContentHeightDp * density).roundToInt().coerceAtLeast(1)
            when (hMode) {
                MeasureSpec.EXACTLY -> hSize
                MeasureSpec.AT_MOST -> desiredPx.coerceAtMost(hSize)
                else -> desiredPx
            }
        } else {
            hSize
        }
        setMeasuredDimension(w, h)
    }

    private fun syncViewportForSize(w: Int, h: Int) {
        if (w <= 0 || h <= 0) return
        val effW = computeViewportWidthPx(w)
        val effH = computeViewportHeightPx(h)
        val wDp = effW.toFloat() / density
        val hDp = if (fitsContent && measuredContentHeightDp > 0f) {
            measuredContentHeightDp.coerceAtLeast(effH.toFloat() / density)
        } else {
            effH.toFloat() / density
        }
        if (wDp != viewportWDp || (!fitsContent && hDp != viewportHDp)) {
            viewportWDp = wDp
            if (!fitsContent) viewportHDp = hDp
            val handle = nativeHandle
            if (handle != 0L) {
                withDeferredListSync { nativeCommit(handle, viewportWDp, viewportHDp, density) }
                onAfterNativeMutation()
                notifyJsViewportChange()
            }
        }
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l
        val h = b - t
        if (mountedInsets?.let { updateWindowSafeArea(it) } == true) {
            screenStack?.syncPageHeaders()
        }
        layoutRootChildren(w, h)
        if (w > 0 && h > 0) {
            syncViewportForSize(w, h)
            val loader = pendingMount
            if (loader != null && parent != null) {
                // Content-sized roots have no document height until the first load.
                val heightDp = if (fitsContent) h / density else viewportHDp
                if (viewportWDp > 0f && heightDp > 0f) {
                    pendingMount = null
                    loader.load(this, viewportWDp, heightDp)
                }
            }
        }
        emitVisualViewportIfChanged()
        if (decorOuterScrimView != null || BakeStickyHelper.hasAnyFixed()) {
            syncDecorOuterScrim(lastOverlayBackdropArgb)
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w <= 0 || h <= 0) return
        syncViewportForSize(w, h)
        emitVisualViewportIfChanged()
        if (decorOuterScrimView != null || BakeStickyHelper.hasAnyFixed()) {
            syncDecorOuterScrim(lastOverlayBackdropArgb)
        }
    }

    /**
     * The keyboard's height in this view's window. A host whose window fits the system windows
     * (decorFitsSystemWindows, the default before Android 15's edge-to-edge) consumes the ime
     * insets in its decor, so they reach this view as 0 and no insets animation runs; the
     * window's own insets still say how tall the keyboard is.
     */
    private fun windowImeBottomPx(): Int =
        if (Build.VERSION.SDK_INT >= 30) rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: 0 else 0

    private fun applyImeWindowInsets(insets: WindowInsets, rootImePx: Int = 0) {
        if (Build.VERSION.SDK_INT < 30) return
        val prevIme = imeBottomInsetPx
        imeBottomInsetPx = maxOf(insets.getInsets(WindowInsets.Type.ime()).bottom, rootImePx)
        val nextIme = imeBottomInsetPx
        if (!imeInsetsGate.reportsChange(prevIme, nextIme)) return
        // A non-animated IME resize (e.g. numeric to text) delivers insets before
        // adjustResize shrinks the form. Measure only the overlap left after layout.
        OneShotPreDrawListener.add(this) {
            if (imeBottomInsetPx != nextIme || !imeInsetsGate.reportsChange(prevIme, nextIme)) return@add
            val overlap = computeImeOverlapPx()
            updateImeKeyboardAvoidance(overlap)
            emitKeyboardEvent(
                state = if (overlap > 0 || imeBottomInsetPx > 0) "didShow" else "didHide",
                overlapPx = overlap,
                targetOverlapPx = overlap,
                progress = if (overlap > 0 || imeBottomInsetPx > 0) 1f else 0f,
            )
        }
    }

    @android.annotation.TargetApi(30)
    private fun createImeWindowInsetsAnimationCallback(): WindowInsetsAnimation.Callback {
        return object : WindowInsetsAnimation.Callback(
            WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE,
        ) {
            private var showing = false

            override fun onPrepare(animation: WindowInsetsAnimation) {
                if ((animation.typeMask and WindowInsets.Type.ime()) != 0) imeInsetsGate.prepare()
            }

            override fun onStart(
                animation: WindowInsetsAnimation,
                bounds: WindowInsetsAnimation.Bounds,
            ): WindowInsetsAnimation.Bounds {
                if ((animation.typeMask and WindowInsets.Type.ime()) != 0) {
                    val activeInsets = modalContainer?.takeIf { modalDialog?.isShowing == true }?.rootWindowInsets
                        ?: rootWindowInsets
                    val endIme = activeInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: bounds.upperBound.bottom
                    // Insets already describe the end frame. A shorter keyboard is still visible,
                    // even when adjustResize leaves no overlap with this view.
                    showing = endIme > 0
                    val targetOverlap = computeImeOverlapPx(overrideImePx = endIme)
                    imeAnimTargetOverlapPx = targetOverlap
                    imeInsetsGate.prepare()
                    emitKeyboardEvent(
                        state = if (showing) "willShow" else "willHide",
                        overlapPx = computeImeOverlapPx(),
                        targetOverlapPx = targetOverlap,
                        progress = if (showing) 0f else 1f,
                        durationMs = animation.durationMillis,
                    )
                }
                return bounds
            }

            override fun onProgress(
                insets: WindowInsets,
                runningAnimations: MutableList<WindowInsetsAnimation>,
            ): WindowInsets {
                imeBottomInsetPx = insets.getInsets(WindowInsets.Type.ime()).bottom
                val overlap = computeImeOverlapPx()
                updateImeKeyboardAvoidance()
                val imeAnim = runningAnimations.firstOrNull { (it.typeMask and WindowInsets.Type.ime()) != 0 }
                val frac = if (imeAnim != null) {
                    val raw = imeAnim.interpolatedFraction.coerceIn(0f, 1f)
                    if (showing) raw else (1f - raw)
                } else null
                emitKeyboardEvent(
                    state = "move",
                    overlapPx = overlap,
                    targetOverlapPx = imeAnimTargetOverlapPx,
                    progress = frac,
                    durationMs = imeAnim?.durationMillis ?: 0L,
                )
                emitVisualViewportIfChanged()
                return insets
            }

            override fun onEnd(animation: WindowInsetsAnimation) {
                if ((animation.typeMask and WindowInsets.Type.ime()) != 0) {
                    val activeInsets = modalContainer?.takeIf { modalDialog?.isShowing == true }?.rootWindowInsets
                        ?: rootWindowInsets
                    activeInsets?.let {
                        imeBottomInsetPx = it.getInsets(WindowInsets.Type.ime()).bottom
                    }
                    imeInsetsGate.end()
                    val overlap = computeImeOverlapPx()
                    imeAnimTargetOverlapPx = overlap
                    updateImeKeyboardAvoidance()
                    emitKeyboardEvent(
                        state = if (overlap > 0 || imeBottomInsetPx > 0) "didShow" else "didHide",
                        overlapPx = overlap,
                        targetOverlapPx = overlap,
                        progress = if (overlap > 0 || imeBottomInsetPx > 0) 1f else 0f,
                        durationMs = 0L,
                    )
                    emitVisualViewportIfChanged()
                }
            }
        }
    }

    override fun onApplyWindowInsets(insets: WindowInsets): WindowInsets {
        applyImeWindowInsets(insets, rootImePx = windowImeBottomPx())
        if (isContainerMounted) mountedInsets = insets
        val safeChanged = updateWindowSafeArea(insets)
        if (safeChanged && !fitsContent) {
            var notified = false
            if (!ignoresSafeArea) {
                screenStack?.syncPageHeaders()
                requestLayout()
                if (width > 0 && height > 0) {
                    layoutRootChildren(width, height)
                    val prevW = viewportWDp
                    val prevH = viewportHDp
                    syncViewportForSize(width, height)
                    notified = prevW != viewportWDp || prevH != viewportHDp
                }
            }
            if (!notified) {
                notifyJsViewportChange()
            }
            sendEvent("safeArea", null)
        }
        emitVisualViewportIfChanged()
        return super.onApplyWindowInsets(insets)
    }

    private fun updateWindowSafeArea(insets: WindowInsets): Boolean {
        // WindowInsets can arrive before layout. A nested container only needs the
        // portion of the system bars that actually overlaps its bounds.
        val local = if (isContainerMounted && width > 0 && height > 0) {
            val pos = IntArray(2)
            getLocationInWindow(pos)
            insets.inset(
                max(0, pos[0]), max(0, pos[1]),
                max(0, rootView.width - pos[0] - width), max(0, rootView.height - pos[1] - height),
            )
        } else insets
        val safePx = extractSafeAreaInsetsPx(local)
        val safeChanged = safePx[0] != windowSafeTopPx ||
            safePx[1] != windowSafeRightPx ||
            safePx[2] != windowSafeBottomPx ||
            safePx[3] != windowSafeLeftPx
        if (safeChanged) {
            windowSafeTopPx = safePx[0]
            windowSafeRightPx = safePx[1]
            windowSafeBottomPx = safePx[2]
            windowSafeLeftPx = safePx[3]
        }
        if (!fitsContent) syncAutoSafeAreaInsets()
        return safeChanged
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (isAttachedToWindow) {
            updateVisibility(if (visibility == View.VISIBLE) "visible" else "hidden")
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        val act = hostActivity()
        val app = act?.application
        if (act != null && app != null && activityLifecycleCallbacks == null) {
            val cb = object : Application.ActivityLifecycleCallbacks {
                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
                override fun onActivityStarted(activity: Activity) {
                    if (activity === act) updateVisibility("visible")
                }
                override fun onActivityResumed(activity: Activity) {}
                override fun onActivityPaused(activity: Activity) {}
                override fun onActivityStopped(activity: Activity) {
                    if (activity === act) updateVisibility("hidden")
                }
                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
                override fun onActivityDestroyed(activity: Activity) {}
            }
            activityLifecycleCallbacks = cb
            registeredLifecycleApp = app
            app.registerActivityLifecycleCallbacks(cb)
        }
        if (Build.VERSION.SDK_INT >= 30) {
            setWindowInsetsAnimationCallback(createImeWindowInsetsAnimationCallback())
        } else if (globalLayoutListener == null) {
            val listener = ViewTreeObserver.OnGlobalLayoutListener {
                val overlap = computeImeOverlapPx()
                emitKeyboardEvent(
                    state = if (overlap > 0) "didShow" else "didHide",
                    overlapPx = overlap,
                    targetOverlapPx = overlap,
                    progress = if (overlap > 0) 1f else 0f,
                )
                emitVisualViewportIfChanged()
            }
            globalLayoutListener = listener
            viewTreeObserver.addOnGlobalLayoutListener(listener)
        }
        if (globalFocusChangeListener == null) {
            val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, newFocus ->
                if (newFocus is EditText) {
                    post {
                        updateImeKeyboardAvoidance()
                        emitVisualViewportIfChanged()
                    }
                }
            }
            globalFocusChangeListener = focusListener
            viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)
        }
        backDispatcher.onAttached()
        if (displayListener == null) {
            val dm = context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
            if (dm != null) {
                lastDisplayRotation = display?.rotation ?: -1
                val listener = object : DisplayManager.DisplayListener {
                    override fun onDisplayAdded(displayId: Int) {}
                    override fun onDisplayRemoved(displayId: Int) {}
                    override fun onDisplayChanged(displayId: Int) {
                        val currentDisplay = display ?: return
                        if (currentDisplay.displayId != displayId) return
                        val nextRotation = currentDisplay.rotation
                        if (nextRotation != lastDisplayRotation) {
                            lastDisplayRotation = nextRotation
                            // A 180-degree landscape flip keeps width/height equal while moving the cutout.
                            requestApplyInsets()
                            modalContainer?.requestApplyInsets()
                        }
                    }
                }
                displayListener = listener
                dm.registerDisplayListener(listener, mainHandler)
            }
        }
        if (syncsHostWindowChrome && lastSyncedPageBg != 0) {
            syncSystemBarsToPageBackground(lastSyncedPageBg)
        }
        requestApplyInsets()
    }

    private fun unregisterLifecycleAndImeObservers() {
        activityLifecycleCallbacks?.let { cb ->
            registeredLifecycleApp?.unregisterActivityLifecycleCallbacks(cb)
        }
        activityLifecycleCallbacks = null
        registeredLifecycleApp = null
        if (Build.VERSION.SDK_INT >= 30) {
            setWindowInsetsAnimationCallback(null)
        }
        globalLayoutListener?.let { listener ->
            if (viewTreeObserver.isAlive) {
                viewTreeObserver.removeOnGlobalLayoutListener(listener)
            }
        }
        globalLayoutListener = null
        displayListener?.let { listener ->
            (context.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager)
                ?.unregisterDisplayListener(listener)
        }
        displayListener = null
        lastDisplayRotation = -1
        globalFocusChangeListener?.let { listener ->
            if (viewTreeObserver.isAlive) {
                viewTreeObserver.removeOnGlobalFocusChangeListener(listener)
            }
        }
        globalFocusChangeListener = null
    }

    override fun onDetachedFromWindow() {
        backDispatcher.onDetached()
        restoreWindowChrome()
        unregisterLifecycleAndImeObservers()
        super.onDetachedFromWindow()
        destroy()
    }

    /**
     * Connects this root to `bake dev` at [address] (`host:port`), which then sends it stylesheet
     * and JS updates and full reloads (BakeDevClient). [build] is the number of the build this
     * root loads. Returns false when [address] is not an address.
     */
    internal fun connectDevServer(address: String, build: Long = 0L): Boolean {
        val (devHost, devPort) = BakeDevProtocol.parseAddress(address) ?: return false
        devClient?.close()
        devBuild = build
        devClient = BakeDevClient(devHost, devPort, build) { frame ->
            mainHandler.post { applyDevFrame(frame) }
        }.also { client ->
            host.onConsoleLog = { level, text -> client.send(BakeDevProtocol.console(level, text)) }
            devShown?.let(client::send)
        }
        return true
    }

    /** A debuggable app started with the `bake_dev_server` extra connects to that dev server. */
    private fun connectDevServerFromIntentIfNeeded() {
        if (devClient != null) return
        if ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
        val extras = hostActivity()?.intent?.extras ?: return
        val address = extras.getString(EXTRA_DEV_SERVER)?.takeIf { it.isNotBlank() } ?: return
        // `am start --ei` sends an int, `--el` a long, `--es` a string: read whichever it is. Without
        // the extra, the build is the name of its directory (`.bake/dev/<n>`).
        @Suppress("DEPRECATION")
        val build = (extras.get(EXTRA_DEV_BUILD) as? Number)?.toLong()
            ?: extras.getString(EXTRA_DEV_BUILD)?.trim()?.toLongOrNull()
            ?: bundleDir?.name?.toLongOrNull()
            ?: 0L
        if (!connectDevServer(address, build)) {
            Log.w(TAG, "$EXTRA_DEV_SERVER is not host:port: $address")
        }
    }

    /** The current build is on screen in [phase] (`baked` or `hydrated`): says so to the dev server. */
    private fun noteDevShown(phase: String, ms: Double = (SystemClock.elapsedRealtime() - createdAtMs).toDouble()) {
        if (devReloading) return
        val frame = BakeDevProtocol.shown(devBuild, ms, phase)
        devShown = frame
        devClient?.send(frame)
    }

    private fun commitForDev(h: Long) {
        if (viewportWDp > 0f && viewportHDp > 0f) {
            withDeferredListSync { nativeCommit(h, viewportWDp, viewportHDp, density) }
            onAfterNativeMutation()
        }
    }

    /** Applies one frame from the dev server, on the main thread, and answers it. */
    private fun applyDevFrame(frame: BakeDevFrame) {
        val client = devClient ?: return
        val h = nativeHandle
        if (h == 0L) return
        val t0 = SystemClock.elapsedRealtimeNanos()
        fun ms() = (SystemClock.elapsedRealtimeNanos() - t0) / 1_000_000.0
        when (frame) {
            is BakeDevFrame.Css -> {
                nativeSetStylesheet(h, frame.key, frame.css)
                commitForDev(h)
                client.send(BakeDevProtocol.applied(frame.seq, 0, ms()))
            }
            is BakeDevFrame.Js -> {
                if (!hermesStarted) {
                    // The patch is for a runtime that is not there yet: the bundle it starts from
                    // is the old one, so only a reload brings this root to the new build.
                    client.send(BakeDevProtocol.error(frame.seq, "the JS runtime has not started", needsReload = true))
                    return
                }
                val error = withDeferredListSync { nativeEvalPatch(h, frame.bytes, "hmr-${frame.seq}.hbc") }
                if (error != null) {
                    // What the patch did before it threw is in the document: show it.
                    commitForDev(h)
                    client.send(BakeDevProtocol.jsError(frame.seq, error))
                    return
                }
                commitForDev(h)
                // The HMR runtime leaves the level it applied (1 a boundary took it, 2 the root
                // rendered again); a patch that does not say is a level 1.
                val level = nativeTakeGlobalNumber(h, "__bakeHmrLastLevel", 1.0).toInt().takeIf { it in 0..3 } ?: 1
                client.send(BakeDevProtocol.applied(frame.seq, level, ms()))
            }
            is BakeDevFrame.Reload -> {
                val dir = File(frame.dir)
                if (!File(dir, "app.hbc").isFile && !File(dir, "app.js").isFile) {
                    client.send(BakeDevProtocol.error(frame.seq, "no app.hbc or app.js in ${frame.dir}", needsReload = false))
                    return
                }
                devReloading = true
                try {
                    resetForReload(h)
                    loadBundle(dir, viewportWDp, viewportHDp, bundleScreen, bundleParams)
                    if (!holdHydration) startHermesIfNeeded()
                } finally {
                    devReloading = false
                }
                devBuild = frame.build
                client.build = frame.build
                val took = ms()
                client.send(BakeDevProtocol.applied(frame.seq, 3, took))
                noteDevShown(if (hermesStarted) "hydrated" else "baked", took)
            }
            is BakeDevFrame.Restart -> {
                host.onConsoleLog = null
                client.close()
                devClient = null
                hostActivity()?.finishAffinity()
                mainHandler.post { exitProcess(0) }
            }
        }
    }

    /**
     * Empties this root for another bundle: what [destroy] ends, except the native instance,
     * which is emptied in place (the JS runtime first, then the document and its views), and the
     * observers of the window this root stays in.
     */
    private fun resetForReload(h: Long) {
        releaseDocumentChrome()
        nativeReset(h)
        hermesStarted = false
        hermesStarting = false
        pendingHbc = null
        intrinsicCommitPending = false
        measuredContentHeightDp = 0f
        lastVvWidthDp = -1f
        lastVvHeightDp = -1f
        lastVvPageLeftDp = -1f
        lastVvPageTopDp = -1f
        devShown = null
        metrics = BakeNativeMetrics()
        pageScrollView.scrollTo(0, 0)
        // The new document starts with what this root told the old one.
        syncEnvironmentFromContext()
        nativeSetExternalChrome(h, !fitsContent, !fitsContent)
        nativeSetInsets(h, insetTopDp, insetRightDp, insetBottomDp, insetLeftDp)
    }

    /** Ends what the mounted document holds outside its own views: dialogs, scrims, chrome, timers. */
    internal var screenStack: BakeScreenStack? = null

    private fun releaseDocumentChrome() {
        backDispatcher.setHasTargets(false)
        screenStack?.dispose()
        dismissModalDialog(clearNativeViewport = false)
        dismissSheetDialog(notifyJs = false)
        pendingHostEvents.clear()
        pendingPreHermesEvents.clear()
        if (motionCallbackPosted) {
            Choreographer.getInstance().removeFrameCallback(motionFrameCallback)
            motionCallbackPosted = false
        }
        scrimView.update(0, null)
        removeDecorOuterScrim()
        lastOverlayBackdropArgb = 0
        hostHeaderBar?.restore()
        hostHeaderBar = null
        hostHeaderLooked = false
        headerPage = null
        activeHeader = null
        pinnedHeader?.let { removeView(it) }
        pinnedHeader = null
        (tabBarHostView as? BakePageContainer)?.hostedTabBar = null
        tabBarHostView = null
        pinnedTabBar?.let { bar ->
            (bar.parent as? BakePageContainer)?.hostedTabBar = null
            bar.interactive = true
            bar.pinnedToRoot = false
            restoreUnpinnedTabBarAppearance(bar)
        }
        pinnedTabBar = null
        moduleSubscriptions.values.forEach { it.cancel() }
        moduleSubscriptions.clear()
        host.cancelAllTimers()
    }

    fun destroy() {
        backDispatcher.dispose()
        pendingMount = null
        mountedInsets = null
        restoreWindowChrome()
        unregisterLifecycleAndImeObservers()
        host.onConsoleLog = null
        devClient?.close()
        devClient = null
        mainHandler.removeCallbacksAndMessages(null)
        releaseDocumentChrome()
        val h = nativeHandle
        if (h != 0L) {
            nativeHandle = 0L
            nativeDestroy(h)
        }
    }

    private external fun nativeCreate(viewHost: BakeViewHost, rootView: View): Long
    private external fun nativeSetInsets(handle: Long, top: Float, right: Float, bottom: Float, left: Float)
    private external fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int
    private external fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray?
    private external fun nativeStartHermesAndHydrate(handle: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray?
    private external fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean
    private external fun nativePreHermesInput(type: String, queued: Int, baked: Boolean, held: Boolean, pending: Boolean): Int
    private external fun nativeDispatchEventFlags(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int
    private external fun nativeFireTimer(handle: Long, timerId: Int)
    private external fun nativeFireRaf(handle: Long, rafId: Int, nowMs: Double)
    private external fun nativeResolveFetch(handle: Long, reqId: Int, status: Int, headers: Any?, body: ByteArray, err: String?)
    private external fun nativeTrimMemory(handle: Long)
    private external fun nativeDestroy(handle: Long)
    private external fun nativeTickMotion(handle: Long, nowMs: Double): Int
    private external fun nativeHasActiveMotion(handle: Long): Boolean
    private external fun nativeContentHeight(handle: Long): Float
    private external fun nativeLoadStylesheet(handle: Long, css: String): Boolean
    private external fun nativeSetStylesheet(handle: Long, key: String, css: String): Boolean
    private external fun nativeEvalPatch(handle: Long, code: ByteArray, url: String): String?
    private external fun nativeTakeGlobalNumber(handle: Long, name: String, fallback: Double): Double
    private external fun nativeReset(handle: Long)
    private external fun nativeSetScrollOffset(nodePtr: Long, x: Float, y: Float)
    private external fun nativeScrollLimit(nodePtr: Long, horizontal: Boolean): Float
    private external fun nativeSetListSlotRow(listNodePtr: Long, slotIndex: Int, row: Int)
    private external fun nativeSetListSlotLayout(listNodePtr: Long, slotIndex: Int, row: Int, xDp: Float, yDp: Float)
    private external fun nativeSetListContentSize(listNodePtr: Long, widthDp: Float, heightDp: Float)
    private external fun nativeSetIntrinsicSize(nodePtr: Long, wDp: Float, hDp: Float)
    private external fun nativeSetViewIntrinsicSize(handle: Long, view: View, wDp: Float, hDp: Float)
    private external fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?)
    private external fun nativeSettlePromise(handle: Long, promiseId: Long, ok: Boolean, value: Any?)
    private external fun nativeDrainWorkerEvents(handle: Long): Int
    private external fun nativeSetGlobal(handle: Long, name: String, value: Any?)
    private external fun nativeEvalScript(handle: Long, code: String, url: String)
    private external fun nativeRootBgArgb(handle: Long): Int
    private external fun nativeCanvasArgb(handle: Long): Int
    private external fun nativeRootScrollLocked(handle: Long): Boolean
    private external fun nativeOverlayBackdropArgb(handle: Long): Int
    private external fun nativeTopOverlayView(handle: Long): View?
    private external fun nativeHasModal(handle: Long): Boolean
    private external fun nativeTopModalView(handle: Long): View?
    private external fun nativeTopOverlayIsModal(handle: Long): Boolean
    private external fun nativeOpenSheetView(handle: Long): View?
    private external fun nativeSetModalViewport(handle: Long, w: Float, h: Float, top: Float, right: Float, bottom: Float, left: Float)
    private external fun nativeClearModalViewport(handle: Long)
    private external fun nativeDismissTopOverlay(handle: Long): Boolean
    private external fun nativeLightDismissAt(handle: Long, xDp: Float, yDp: Float): Boolean
    private external fun nativeViewById(handle: Long, id: String): View?
    private external fun nativeViewByIdWithin(handle: Long, scope: String, id: String): View?
    private external fun nativeSetExternalChrome(handle: Long, externalHeader: Boolean, externalTabBar: Boolean)
    private external fun nativeSetRootScrollOffset(handle: Long, xDp: Float, yDp: Float)
    private external fun nativeSetScreen(handle: Long, screen: String?)
    private external fun nativeSetScreenGroup(handle: Long, group: String?)
    private external fun nativeSetScreenParams(handle: Long, params: Any?)
    private external fun nativeResolveScreen(
        manifestJson: String?,
        explicitScreen: String?,
        savedGroup: String?,
        explicitParamsJson: String?,
    ): Array<String?>?
    private external fun nativePrefetchInputKeys(
        manifestJson: String?,
        resolvedScreen: String?,
    ): String?
    private external fun nativeResolvePrefetches(
        manifestJson: String?,
        resolvedScreen: String?,
        frameParamsJson: String?,
        initialPropsJson: String?,
        storageJson: String?,
        allowHttp: Boolean,
    ): String?
    private external fun nativeSetEnvironment(handle: Long, dark: Boolean, dpr: Float, rtl: Boolean, locale: String)
    private external fun nativeSetFontScale(handle: Long, fontScale: Float): Boolean
    private external fun nativeLayoutDumpJson(handle: Long): String?
    private external fun nativeViewForNode(handle: Long, nodePtr: Long): View?
}
