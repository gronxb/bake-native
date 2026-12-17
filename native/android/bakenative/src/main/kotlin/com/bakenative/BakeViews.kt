package com.bakenative

import android.content.Context
import android.content.res.AssetManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.media.ExifInterface
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.Layout
import android.text.Spannable
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import android.text.TextWatcher
import android.text.method.KeyListener
import android.text.method.PasswordTransformationMethod
import android.util.Base64
import android.util.LruCache
import android.util.TypedValue
import android.view.Choreographer
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.TextAttribute
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.OverScroller
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.VideoView
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.util.Locale
import java.util.WeakHashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Direct-frame view contract driven by `bake-core` via cached JNI callbacks (zero Android measure/layout passes).
 */
interface BakeFramedView {
    fun applyFrame(l: Int, t: Int, r: Int, b: Int)
    fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int = 0,
        borderStyle: Int = 0,
    )
}

/**
 * Contract for app-registered custom native views (`customTypeId >= 100`) that accept JSON/string
 * payloads from JS (`customPayload`) and emit custom events back to JS listeners.
 */
interface BakeNativeCustomView {
    fun applyCustomPayload(payload: String)
    fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?)
    /** Optional intrinsic size reporter (in dp) for content-sized custom views (e.g. rich text / markdown). */
    fun setIntrinsicSizeReporter(reporter: ((wDp: Float, hDp: Float) -> Unit)?) {}
}

/**
 * Sticky or fixed positioning constraint emitted by `bake-core` for zero-relayout scroll tracking.
 */
data class BakeStickyConstraint(
    val edgeMask: Int,
    val insetTop: Float,
    val insetRight: Float,
    val insetBottom: Float,
    val insetLeft: Float,
    val flowX: Float,
    val flowY: Float,
    val flowW: Float,
    val flowH: Float,
    val limitX: Float,
    val limitY: Float,
    val limitW: Float,
    val limitH: Float,
) {
    fun offsetForScroll(scrollX: Float, scrollY: Float, vpW: Float, vpH: Float): Pair<Float, Float> {
        if ((edgeMask and 16) != 0) {
            return scrollX to scrollY
        }
        var dx = 0f
        var dy = 0f
        if ((edgeMask and 1) != 0) {
            val desiredY = scrollY + insetTop
            val maxY = max(limitY + limitH - flowH, flowY)
            val clamped = desiredY.coerceIn(flowY, maxY)
            dy = clamped - flowY
        } else if ((edgeMask and 4) != 0) {
            val desiredY = scrollY + vpH - insetBottom - flowH
            val minY = min(limitY, flowY)
            val clamped = desiredY.coerceIn(minY, flowY)
            dy = clamped - flowY
        }
        if ((edgeMask and 8) != 0) {
            val desiredX = scrollX + insetLeft
            val maxX = max(limitX + limitW - flowW, flowX)
            val clamped = desiredX.coerceIn(flowX, maxX)
            dx = clamped - flowX
        } else if ((edgeMask and 2) != 0) {
            val desiredX = scrollX + vpW - insetRight - flowW
            val minX = min(limitX, flowX)
            val clamped = desiredX.coerceIn(minX, flowX)
            dx = clamped - flowX
        }
        return dx to dy
    }
}

internal class BakeViewTransformState(
    var baseTxPx: Float = 0f,
    var baseTyPx: Float = 0f,
    var stickyTxPx: Float = 0f,
    var stickyTyPx: Float = 0f,
    var originXPct: Float = 50f,
    var originYPct: Float = 50f,
    var sticky: BakeStickyConstraint? = null,
    var stickyElevatedZ: Boolean = false,
    var savedTranslationZ: Float = 0f,
    var useMatrix: Boolean = false,
    var mA: Float = 1f,
    var mB: Float = 0f,
    var mC: Float = 0f,
    var mD: Float = 1f,
    var animMatrix: Matrix? = null,
    val matrixVals: FloatArray = FloatArray(9),
)

internal object BakeStickyHelper {
    private const val STICKY_DEFAULT_Z_DP = 10f
    private val states = WeakHashMap<View, BakeViewTransformState>()
    private val stickyViews = WeakHashMap<View, BakeViewTransformState>()
    private val fixedViews = java.util.Collections.newSetFromMap(WeakHashMap<View, Boolean>())

    fun state(view: View): BakeViewTransformState =
        states.getOrPut(view) { BakeViewTransformState() }

    fun stateOrNull(view: View): BakeViewTransformState? = states[view]

    fun activeAnimationMatrix(view: View): Matrix? =
        if (states.isEmpty()) null else states[view]?.takeIf { it.useMatrix }?.animMatrix

    fun hasActiveSticky(view: View): Boolean = (states[view]?.sticky?.edgeMask ?: 0) != 0

    fun isFixed(view: View): Boolean = ((states[view]?.sticky?.edgeMask ?: 0) and 16) != 0

    fun hasAnyFixed(): Boolean = fixedViews.isNotEmpty()

    fun stickyMinZPx(view: View): Float = STICKY_DEFAULT_Z_DP * view.resources.displayMetrics.density

    fun hasStickyInSubtree(view: View): Boolean {
        if (stickyViews.isEmpty()) return false
        if (hasActiveSticky(view)) return true
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                if (hasStickyInSubtree(view.getChildAt(i))) return true
            }
        }
        return false
    }

    fun hasFixedInSubtree(view: View): Boolean {
        if (fixedViews.isEmpty()) return false
        if (isFixed(view)) return true
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                if (hasFixedInSubtree(view.getChildAt(i))) return true
            }
        }
        return false
    }

    fun refreshEnclosingScrolls(view: View) {
        if (!hasStickyInSubtree(view)) return
        var nearest: BakeScroll? = null
        var outermost: BakeScroll? = null
        var p = view.parent
        while (p is View) {
            if (p is BakeScroll) {
                if (nearest == null) nearest = p
                outermost = p
            }
            p = p.parent
        }
        nearest?.updateStickyDescendants()
        if (outermost != null && outermost !== nearest && hasFixedInSubtree(view)) {
            outermost.updateStickyDescendants()
        }
    }

    private fun applyAnimationMatrix(view: View, st: BakeViewTransformState) {
        val m = st.animMatrix ?: Matrix().also { st.animMatrix = it }
        val vals = st.matrixVals
        val px = view.width * (st.originXPct / 100f)
        val py = view.height * (st.originYPct / 100f)
        val finalTx = st.baseTxPx + st.stickyTxPx
        val finalTy = st.baseTyPx + st.stickyTyPx
        vals[0] = st.mA
        vals[1] = st.mC
        vals[2] = finalTx + px - st.mA * px - st.mC * py
        vals[3] = st.mB
        vals[4] = st.mD
        vals[5] = finalTy + py - st.mB * px - st.mD * py
        vals[6] = 0f
        vals[7] = 0f
        vals[8] = 1f
        m.setValues(vals)
        view.setAnimationMatrix(m)
    }

    fun applyBaseTransformMatrix(
        view: View,
        a: Float,
        b: Float,
        c: Float,
        d: Float,
        txPx: Float,
        tyPx: Float,
        originXPct: Float,
        originYPct: Float,
    ) {
        if (a == 1f && b == 0f && c == 0f && d == 1f) {
            applyBaseTransform(view, txPx, tyPx, 1f, 1f, 0f, originXPct, originYPct)
            return
        }
        val sx = hypot(a.toDouble(), b.toDouble()).toFloat()
        val det = a * d - b * c
        val syMag = hypot(c.toDouble(), d.toDouble()).toFloat()
        val sy = if (sx > 1e-6f) {
            if (det < 0f) -syMag else syMag
        } else {
            d
        }
        val tol = 1e-5f * max(1f, max(sx, syMag))
        val orthogonal = if (sx > 1e-6f) {
            val cosR = a / sx
            val sinR = b / sx
            abs(-sy * sinR - c) <= tol && abs(sy * cosR - d) <= tol
        } else {
            abs(c) <= tol
        }
        if (orthogonal) {
            val rotateDeg = if (sx > 1e-6f) {
                Math.toDegrees(atan2(b.toDouble(), a.toDouble())).toFloat()
            } else {
                0f
            }
            applyBaseTransform(view, txPx, tyPx, sx, sy, rotateDeg, originXPct, originYPct)
            return
        }
        val st = state(view)
        st.baseTxPx = txPx
        st.baseTyPx = tyPx
        st.originXPct = originXPct
        st.originYPct = originYPct
        st.mA = a
        st.mB = b
        st.mC = c
        st.mD = d
        st.useMatrix = true
        if (view.translationX != 0f) view.translationX = 0f
        if (view.translationY != 0f) view.translationY = 0f
        if (view.scaleX != 1f) view.scaleX = 1f
        if (view.scaleY != 1f) view.scaleY = 1f
        if (view.rotation != 0f) view.rotation = 0f
        applyAnimationMatrix(view, st)
    }

    fun applyBaseTransform(
        view: View,
        txPx: Float,
        tyPx: Float,
        sx: Float,
        sy: Float,
        rotateDeg: Float,
        originXPct: Float,
        originYPct: Float,
    ) {
        val existing = if (states.isEmpty()) null else states[view]
        if (existing == null && txPx == 0f && tyPx == 0f && sx == 1f && sy == 1f && rotateDeg == 0f && originXPct == 50f && originYPct == 50f) {
            if (view.translationX != 0f) view.translationX = 0f
            if (view.translationY != 0f) view.translationY = 0f
            if (view.scaleX != 1f) view.scaleX = 1f
            if (view.scaleY != 1f) view.scaleY = 1f
            if (view.rotation != 0f) view.rotation = 0f
            return
        }
        val st = existing ?: state(view)
        if (st.useMatrix) {
            st.useMatrix = false
            view.setAnimationMatrix(null)
        }
        st.baseTxPx = txPx
        st.baseTyPx = tyPx
        st.originXPct = originXPct
        st.originYPct = originYPct
        val finalTx = st.baseTxPx + st.stickyTxPx
        val finalTy = st.baseTyPx + st.stickyTyPx
        if (view.translationX != finalTx) view.translationX = finalTx
        if (view.translationY != finalTy) view.translationY = finalTy
        if (view.scaleX != sx) view.scaleX = sx
        if (view.scaleY != sy) view.scaleY = sy
        if (view.rotation != rotateDeg) view.rotation = rotateDeg
        if (view.width > 0 && view.height > 0 && (originXPct != 50f || originYPct != 50f || sx != 1f || sy != 1f || rotateDeg != 0f)) {
            val px = view.width * (originXPct / 100f)
            val py = view.height * (originYPct / 100f)
            if (view.pivotX != px) view.pivotX = px
            if (view.pivotY != py) view.pivotY = py
        }
    }

    fun reapplyPivot(view: View) {
        val st = states[view] ?: return
        if (view.width > 0 && view.height > 0) {
            if (st.useMatrix) {
                applyAnimationMatrix(view, st)
            } else {
                view.pivotX = view.width * (st.originXPct / 100f)
                view.pivotY = view.height * (st.originYPct / 100f)
            }
        }
    }

    fun setSticky(view: View, constraint: BakeStickyConstraint?) {
        val st = state(view)
        val activeConstraint = constraint?.takeIf { it.edgeMask != 0 }
        st.sticky = activeConstraint
        if (activeConstraint == null) stickyViews.remove(view) else stickyViews[view] = st
        if (activeConstraint != null && (activeConstraint.edgeMask and 16) != 0) {
            fixedViews.add(view)
        } else {
            fixedViews.remove(view)
        }
        if (activeConstraint == null) {
            st.stickyTxPx = 0f
            st.stickyTyPx = 0f
            if (st.useMatrix) {
                applyAnimationMatrix(view, st)
            } else {
                view.translationX = st.baseTxPx
                view.translationY = st.baseTyPx
            }
            if (st.stickyElevatedZ) {
                val minZ = stickyMinZPx(view)
                if (view.translationZ == minZ) {
                    view.translationZ = st.savedTranslationZ
                }
                st.stickyElevatedZ = false
                st.savedTranslationZ = 0f
            }
            return
        }
        val minZ = stickyMinZPx(view)
        if (view.translationZ < minZ) {
            if (!st.stickyElevatedZ) {
                st.savedTranslationZ = view.translationZ
                st.stickyElevatedZ = true
            }
            view.translationZ = minZ
        }
        refreshEnclosingScrolls(view)
    }

    // Resolve the current parent chain so recycled rows and reparented subtrees
    // need no attach/detach hooks. Sticky follows the nearest scroll, fixed the outermost.
    private fun scrollOwner(view: View, fixed: Boolean): BakeScroll? {
        var owner: BakeScroll? = null
        var p = view.parent
        while (p is View) {
            if (p is BakeScroll) {
                if (!fixed) return p
                owner = p
            }
            p = p.parent
        }
        return owner
    }

    fun applyStickyInScroll(
        scroll: BakeScroll,
        scrollXPx: Int,
        scrollYPx: Int,
        vpWPx: Int,
        vpHPx: Int,
        density: Float,
    ) {
        if (stickyViews.isEmpty()) return
        val sxDp = scrollXPx.toFloat() / density
        val syDp = scrollYPx.toFloat() / density
        val vpWDp = vpWPx.toFloat() / density
        val vpHDp = vpHPx.toFloat() / density
        // A sticky parent carries its subtree. Resolve its current offset independently
        // of iteration order, stopping at the scroll container that owns this constraint.
        fun remainingScroll(view: View): Pair<Float, Float> {
            var parent = view.parent
            while (parent is View && parent !== scroll) {
                val ancestor = stickyViews[parent]?.sticky
                if (ancestor != null) {
                    val (x, y) = remainingScroll(parent)
                    val (dx, dy) = ancestor.offsetForScroll(x, y, vpWDp, vpHDp)
                    return x - dx to y - dy
                }
                parent = parent.parent
            }
            return sxDp to syDp
        }
        for ((child, st) in stickyViews) {
            val sc = st.sticky ?: continue
            if (scrollOwner(child, (sc.edgeMask and 16) != 0) !== scroll) continue
            val (sx, sy) = remainingScroll(child)
            val (dxDp, dyDp) = sc.offsetForScroll(sx, sy, vpWDp, vpHDp)
            st.stickyTxPx = dxDp * density
            st.stickyTyPx = dyDp * density
            if (st.useMatrix) {
                applyAnimationMatrix(child, st)
            } else {
                child.translationX = st.baseTxPx + st.stickyTxPx
                child.translationY = st.baseTyPx + st.stickyTyPx
            }
        }
    }
}

/**
 * Extensible CustomView(typeId) factory registry for `:views-video`, `:controls`, charts, and app native views.
 */
object BakeNativeCustomViewRegistry {
    private class Entry(val name: String?, val make: (Context) -> View)
    private val factories = ConcurrentHashMap<Int, Entry>()
    private val builtins = listOf("CameraView", "WebView").associateBy(::typeIdFor)

    /**
     * Deterministic CustomView type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
     * mapped into `[1000, 60999]`). Matches `customViewTypeId(name)` in JS, Swift, and Rust.
     */
    fun typeIdFor(name: String): Int {
        var h = 0x811c9dc5.toInt()
        for (b in name.toByteArray(Charsets.UTF_8)) {
            h = (h xor (b.toInt() and 0xFF)) * 0x01000193
        }
        val unsigned = h.toLong() and 0xFFFF_FFFFL
        return 1000 + (unsigned % 60000L).toInt()
    }

    fun register(typeId: Int, factory: (Context) -> View) {
        factories[typeId] = Entry(null, factory)
    }

    fun register(name: String, factory: (Context) -> View) {
        factories.compute(typeIdFor(name)) { id, entry ->
            val previous = entry?.name ?: builtins[id]
            require(previous == null || previous == name) { "Custom views $previous and $name share type ID $id" }
            Entry(name, factory)
        }
    }

    fun <V : View> register(view: NativeView<V>) {
        val definition = view.definition()
        register(definition.name) { context -> DefinedView(context, definition) }
    }

    fun unregister(typeId: Int) {
        factories.remove(typeId)
    }

    fun unregister(name: String) {
        factories.computeIfPresent(typeIdFor(name)) { _, entry ->
            if (entry.name == null || entry.name == name) null else entry
        }
    }

    fun create(typeId: Int, context: Context): View? = factories[typeId]?.make?.invoke(context)
}

internal object BakeTypefaceCache {
    private val cache = HashMap<Int, Typeface>()
    private val registeredFiles = LinkedHashMap<String, MutableList<File>>()
    private val registeredAssetPaths = HashSet<String>()
    private val bundledFamilyTypefaces = LinkedHashMap<String, Typeface>()
    private val puaGlyphCache = HashMap<Int, Typeface?>()
    private val glyphProbePaint = Paint()
    @Volatile
    private var defaultFamily: String? = null
    @Volatile
    private var customBaseTypeface: Typeface? = null
    @Volatile
    private var customHasBoldFace: Boolean = false
    @Volatile
    private var customHasItalicFace: Boolean = false

    @Synchronized
    fun registerFont(family: String, file: File) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        if (list.none { it.absolutePath == file.absolutePath }) {
            list.add(file)
        }
        val tf = runCatching { Typeface.createFromFile(file) }.getOrNull()
        if (tf != null) {
            bundledFamilyTypefaces[family] = tf
            puaGlyphCache.clear()
        }
        rebuildBaseLocked()
    }

    @Synchronized
    fun registerAssetFont(family: String, assets: AssetManager, assetPath: String) {
        if (assetPath.isEmpty()) return
        val dedupeKey = "$family|$assetPath"
        if (!registeredAssetPaths.add(dedupeKey)) return
        val tf = runCatching { Typeface.createFromAsset(assets, assetPath) }.getOrNull() ?: return
        bundledFamilyTypefaces[family] = tf
        puaGlyphCache.clear()
    }

    @Synchronized
    fun getForText(
        text: String,
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        if (bundledFamilyTypefaces.isNotEmpty() && text.isNotEmpty()) {
            val puaCp = firstPrivateUseCodePoint(text)
            if (puaCp >= 0) {
                val resolved = if (puaGlyphCache.containsKey(puaCp)) {
                    puaGlyphCache[puaCp]
                } else {
                    val sample = String(Character.toChars(puaCp))
                    var match: Typeface? = null
                    for (tf in bundledFamilyTypefaces.values) {
                        glyphProbePaint.typeface = tf
                        if (glyphProbePaint.hasGlyph(sample)) {
                            match = tf
                            break
                        }
                    }
                    puaGlyphCache[puaCp] = match
                    match
                }
                if (resolved != null) {
                    return resolved
                }
            }
        }
        return get(weight, italic, fontSynthesis)
    }

    private fun firstPrivateUseCodePoint(text: String): Int {
        var i = 0
        val n = text.length
        while (i < n) {
            val cp = Character.codePointAt(text, i)
            if ((cp in 0xE000..0xF8FF) || (cp in 0xF0000..0xFFFFD) || (cp in 0x100000..0x10FFFD)) {
                return cp
            }
            i += Character.charCount(cp)
        }
        return -1
    }

    @Synchronized
    fun setDefaultFamily(family: String?) {
        defaultFamily = family
        rebuildBaseLocked()
    }

    fun currentDefaultFamily(): String = defaultFamily ?: "sans-serif"

    private fun rebuildBaseLocked() {
        cache.clear()
        customHasBoldFace = false
        customHasItalicFace = false
        val primaryName = defaultFamily
        val primaryFiles = primaryName?.let { registeredFiles[it] }
        if (primaryFiles.isNullOrEmpty()) {
            customBaseTypeface = null
            return
        }
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                fun buildFamily(files: List<File>, isPrimary: Boolean): FontFamily? {
                    var b: FontFamily.Builder? = null
                    val seenStyles = HashSet<Long>()
                    for (f in files) {
                        val font = Font.Builder(f).build()
                        val st = font.style
                        val styleKey = (st.weight.toLong() shl 8) or st.slant.toLong()
                        if (!seenStyles.add(styleKey)) continue
                        if (isPrimary) {
                            if (st.weight >= 600) customHasBoldFace = true
                            if (st.slant != android.graphics.fonts.FontStyle.FONT_SLANT_UPRIGHT) customHasItalicFace = true
                        }
                        b = if (b == null) FontFamily.Builder(font) else b.addFont(font)
                    }
                    return b?.build()
                }
                val primary = buildFamily(primaryFiles, isPrimary = true)
                if (primary != null) {
                    val tb = Typeface.CustomFallbackBuilder(primary)
                    for ((fam, files) in registeredFiles) {
                        if (fam == primaryName || files.isEmpty()) continue
                        buildFamily(files, isPrimary = false)?.let { tb.addCustomFallback(it) }
                    }
                    customBaseTypeface = tb.build()
                    return
                }
            } catch (_: Throwable) {
            }
        }
        customBaseTypeface = runCatching { Typeface.createFromFile(primaryFiles.first()) }.getOrNull()
    }

    @Synchronized
    fun addFallbackFamiliesTo(tb: Typeface.CustomFallbackBuilder) {
        if (Build.VERSION.SDK_INT < 29) return
        val primaryName = defaultFamily
        for ((fam, files) in registeredFiles) {
            if (fam == primaryName || files.isEmpty()) continue
            var b: FontFamily.Builder? = null
            val seenStyles = HashSet<Long>()
            for (f in files) {
                val font = runCatching { Font.Builder(f).build() }.getOrNull() ?: continue
                val st = font.style
                val styleKey = (st.weight.toLong() shl 8) or st.slant.toLong()
                if (!seenStyles.add(styleKey)) continue
                b = if (b == null) FontFamily.Builder(font) else b.addFont(font)
            }
            b?.build()?.let { tb.addCustomFallback(it) }
        }
    }

    @Synchronized
    fun get(
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        val clamped = weight.coerceIn(100, 900)
        val synthWeight = (fontSynthesis and FONT_SYNTHESIS_WEIGHT) != 0
        val synthStyle = (fontSynthesis and FONT_SYNTHESIS_STYLE) != 0
        val key = (clamped shl 3) or (if (italic) 4 else 0) or (fontSynthesis and 3)
        val custom = customBaseTypeface
        if (custom != null) {
            return cache.getOrPut(key) {
                val effWeight = if (customHasBoldFace || synthWeight) {
                    if (customHasBoldFace) clamped else 400
                } else {
                    400
                }
                val effItalic = italic && (customHasItalicFace || synthStyle)
                if ((effWeight != 400 || effItalic) && Build.VERSION.SDK_INT >= 28) {
                    Typeface.create(custom, effWeight, effItalic)
                } else {
                    custom
                }
            }
        }
        return cache.getOrPut(key) {
            val effWeight = if (synthWeight) clamped else 400
            val effItalic = italic && synthStyle
            if (Build.VERSION.SDK_INT >= 28) {
                Typeface.create(Typeface.DEFAULT, effWeight, effItalic)
            } else {
                val style = when {
                    effWeight >= 600 && effItalic -> Typeface.BOLD_ITALIC
                    effWeight >= 600 -> Typeface.BOLD
                    effItalic -> Typeface.ITALIC
                    else -> Typeface.NORMAL
                }
                Typeface.create(Typeface.DEFAULT, style)
            }
        }
    }
}

/**
 * Where Chromium puts a text line's baseline, device px: the line box `lineH` tall from `top`,
 * the content area (`ascent` + descent, each already rounded to a device pixel) centred in it
 * with the leading above it floored to a device pixel, the baseline `ascent` below that.
 */
internal fun chromiumBaseline(top: Float, lineH: Float, ascent: Float, contentArea: Float): Float =
    top + kotlin.math.floor(((lineH - contentArea) * 0.5f).toDouble()).toFloat() + ascent

/**
 * CSS Text 3 / UAX #14 allows a soft wrap opportunity after an explicit ASCII hyphen (`-`)
 * between word characters (e.g. `app-owned` -> `app-` / `owned`) even under `hyphens: none`,
 * whereas Android's Minikin suppresses hyphen breaks when `HYPHENATION_FREQUENCY_NONE` is active.
 * Inserting a zero-width space (`\u200B`) after explicit intra-word hyphens restores Chromium's
 * break opportunity without enabling automatic dictionary hyphenation and without splitting
 * negative numbers (`-14.43%`), CLI flags (`--foo`), or spaced dashes (` - `).
 */
internal fun withExplicitHyphenBreaks(text: String): String {
    if (text.indexOf('-') < 0) return text
    var sb: StringBuilder? = null
    val n = text.length
    for (i in 0 until n) {
        val c = text[i]
        if (c == '-' && i > 0 && i + 1 < n) {
            val prev = text[i - 1]
            val next = text[i + 1]
            if (!prev.isWhitespace() && prev != '-' && next.isLetter()) {
                if (sb == null) {
                    sb = StringBuilder(n + 8)
                    sb.append(text, 0, i + 1)
                } else {
                    sb.append(c)
                }
                sb.append('\u200B')
                continue
            }
        }
        sb?.append(c)
    }
    return sb?.toString() ?: text
}

internal class BakeTextMeasurer(
    private val density: Float,
    textLocale: java.util.Locale? = null,
) {
    // Layout revisits labels while resolving their parents' sizes. Key by the
    // resolved face so a newly loaded font can't reuse the fallback's metrics.
    private data class MeasureKey(
        val text: String,
        val face: Typeface,
        val size: Float,
        val lines: Int,
        val width: Float,
    )

    private val measurements = LruCache<MeasureKey, Long>(256)
    private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        hinting = Paint.HINTING_OFF
        if (textLocale != null) {
            this.textLocale = textLocale
        }
    }

    fun measure(
        text: String,
        fontSizeDp: Float,
        weight: Int,
        maxLines: Int,
        maxWidthDp: Float,
    ): Long {
        val face = BakeTypefaceCache.getForText(text, weight)
        // Bound retained text as well as entry count. Long paragraphs go straight to layout.
        if (text.length > 256) return measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
        val key = MeasureKey(text, face, fontSizeDp, maxLines, maxWidthDp)
        measurements.get(key)?.let { return it }
        val result = measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
        measurements.put(key, result)
        return result
    }

    private fun ceilDeviceLayoutUnitDp(widthPx: Float): Float {
        if (!(widthPx > 0f)) return 0f
        return (ceil(widthPx.toDouble() * 64.0) / (64.0 * density.toDouble())).toFloat()
    }

    /**
     * Exact single/multi-line advance width at device scale (matching Blink zoom-for-DSF
     * `LayoutUnit` 1/64 device-px precision), avoiding `Layout.getDesiredWidth`'s whole-dp
     * `Math.ceil` inflation that accumulates across inline runs and shifts right-aligned/RTL text.
     */
    private fun countHardBreakLines(text: String, maxLines: Int): Int {
        var lines = 1
        var i = 0
        val len = text.length
        while (i < len) {
            val ch = text[i]
            if (ch == '\r') {
                lines++
                if (i + 1 < len && text[i + 1] == '\n') i++
            } else if (ch == '\n') {
                lines++
            }
            i++
        }
        return if (maxLines > 0) min(lines, maxLines) else lines
    }

    private fun measureExactDesiredDp(text: String, fontSizeDp: Float, face: Typeface): Float {
        paint.textSize = fontSizeDp * density
        paint.typeface = face
        var widestPx = 0f
        var start = 0
        val len = text.length
        while (start <= len) {
            var nl = start
            while (nl < len && text[nl] != '\n' && text[nl] != '\r') nl++
            if (nl > start) {
                val adv = paint.getRunAdvance(text, start, nl, start, nl, false, nl)
                val wPx = if (adv > 0f) adv else paint.measureText(text, start, nl)
                if (wPx > widestPx) widestPx = wPx
            }
            start = if (nl < len && text[nl] == '\r' && nl + 1 < len && text[nl + 1] == '\n') nl + 2 else nl + 1
        }
        paint.textSize = fontSizeDp
        return if (widestPx > 0f) ceilDeviceLayoutUnitDp(widestPx) else Layout.getDesiredWidth(text, paint)
    }

    private fun measureMixedDesiredDp(
        text: String,
        runs: List<BakeFontRun>,
        primaryFace: Typeface,
        fontSizeDp: Float,
    ): Float {
        paint.textSize = fontSizeDp * density
        var widestPx = 0f
        var start = 0
        val len = text.length
        while (start <= len) {
            var nl = start
            while (nl < len && text[nl] != '\n' && text[nl] != '\r') nl++
            if (nl > start) {
                var linePx = 0f
                for (r in runs) {
                    val rs = max(start, r.start)
                    val re = min(nl, r.end)
                    if (re <= rs) continue
                    paint.typeface = r.typeface
                    val adv = paint.getRunAdvance(text, rs, re, rs, re, false, re)
                    linePx += if (adv > 0f) adv else paint.measureText(text, rs, re)
                }
                if (linePx > widestPx) widestPx = linePx
            }
            start = if (nl < len && text[nl] == '\r' && nl + 1 < len && text[nl + 1] == '\n') nl + 2 else nl + 1
        }
        paint.typeface = primaryFace
        paint.textSize = fontSizeDp
        return if (widestPx > 0f) ceilDeviceLayoutUnitDp(widestPx) else {
            val spanned = BakeFontRegistry.toSpannable(text, runs)
            Layout.getDesiredWidth(spanned, paint)
        }
    }

    private fun measureUncached(
        text: String,
        fontSizeDp: Float,
        face: Typeface,
        maxLines: Int,
        maxWidthDp: Float,
    ): Long {
        val naturalLineHDp = lineMetrics(face, fontSizeDp)[2]
        if (text.isEmpty()) {
            return packFloats(0f, naturalLineHDp)
        }
        val desiredDp = measureExactDesiredDp(text, fontSizeDp, face)
        val hasMaxW = maxWidthDp >= 0f && maxWidthDp.isFinite()

        if (maxLines == 1 || !hasMaxW || desiredDp <= maxWidthDp + 0.05f) {
            val wDp = if (hasMaxW) min(desiredDp, maxWidthDp) else desiredDp
            val lineCount = if (maxLines == 1) 1 else countHardBreakLines(text, maxLines)
            return packFloats(wDp, lineCount * naturalLineHDp)
        }

        val scale = 8f
        paint.textSize = fontSizeDp * scale
        val layoutWidth = max(1, (maxWidthDp * scale).roundToInt())
        val layoutText = withExplicitHyphenBreaks(text)
        val builder = StaticLayout.Builder.obtain(layoutText, 0, layoutText.length, paint, layoutWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setIncludePad(false)
        if (maxLines > 0) {
            builder.setMaxLines(maxLines)
            builder.setEllipsize(TextUtils.TruncateAt.END)
        }
        val sl = builder.build()
        val wDp = if (sl.lineCount > 1 && hasMaxW) {
            maxWidthDp
        } else {
            var widest = 0f
            for (i in 0 until sl.lineCount) {
                val lw = sl.getLineWidth(i)
                if (lw > widest) widest = lw
            }
            val wDpRaw = widest / scale
            if (hasMaxW) min(wDpRaw, maxWidthDp) else wDpRaw
        }
        val hDp = sl.lineCount.coerceAtLeast(1) * naturalLineHDp
        return packFloats(wDp, hDp)
    }

    /**
     * The font [measure] lays `text` out in at `fontSizeDp` / `weight`: its ascent, descent and
     * `line-height: normal` (dp), ascent and descent each rounded to a device pixel, as Chromium
     * rounds them (15px Bake Parity Sans at 2x: 17.5 + 4.5 = 22, not 17 + 4). Leaves the paint at that
     * font. The core's `font_metrics` (with no text) and every measured line use it.
     */
    fun lineMetrics(text: String, fontSizeDp: Float, weight: Int): FloatArray =
        lineMetrics(BakeTypefaceCache.getForText(text, weight), fontSizeDp)

    fun measureStyled(
        fontFamilyCsv: String,
        text: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        maxLines: Int,
        maxWidthDp: Float,
        fontSynthesis: Int,
    ): Long {
        val families = parseCssFamilyList(fontFamilyCsv)
        val resolved = BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, text)
            ?: return 0L
        val runs = resolved.runs
        if (runs == null || runs.size <= 1) {
            val face = resolved.primaryTypeface
            if (text.length > 256) return measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
            val key = MeasureKey(text, face, fontSizeDp, maxLines, maxWidthDp)
            measurements.get(key)?.let { return it }
            val result = measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
            measurements.put(key, result)
            return result
        }
        return measureMixedRunsUncached(text, runs, resolved.primaryTypeface, fontSizeDp, maxLines, maxWidthDp)
    }

    fun lineMetricsStyled(
        fontFamilyCsv: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
    ): FloatArray? {
        val families = parseCssFamilyList(fontFamilyCsv)
        val resolved = BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, "") ?: return null
        return lineMetrics(resolved.primaryTypeface, fontSizeDp)
    }

    private fun measureMixedRunsUncached(
        text: String,
        runs: List<BakeFontRun>,
        primaryFace: Typeface,
        fontSizeDp: Float,
        maxLines: Int,
        maxWidthDp: Float,
    ): Long {
        val naturalLineHDp = lineMetrics(primaryFace, fontSizeDp)[2]
        if (text.isEmpty()) return packFloats(0f, naturalLineHDp)
        val desiredDp = measureMixedDesiredDp(text, runs, primaryFace, fontSizeDp)
        val hasMaxW = maxWidthDp >= 0f && maxWidthDp.isFinite()
        if (maxLines == 1 || !hasMaxW || desiredDp <= maxWidthDp + 0.05f) {
            val wDp = if (hasMaxW) min(desiredDp, maxWidthDp) else desiredDp
            val lineCount = if (maxLines == 1) 1 else countHardBreakLines(text, maxLines)
            return packFloats(wDp, lineCount * naturalLineHDp)
        }
        val spanned = BakeFontRegistry.toSpannable(text, runs)
        val scale = 8f
        paint.textSize = fontSizeDp * scale
        val layoutWidth = max(1, (maxWidthDp * scale).roundToInt())
        val builder = StaticLayout.Builder.obtain(spanned, 0, spanned.length, paint, layoutWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setIncludePad(false)
        if (maxLines > 0) {
            builder.setMaxLines(maxLines)
            builder.setEllipsize(TextUtils.TruncateAt.END)
        }
        val sl = builder.build()
        val wDp = if (sl.lineCount > 1 && hasMaxW) {
            maxWidthDp
        } else {
            var widest = 0f
            for (i in 0 until sl.lineCount) {
                val lw = sl.getLineWidth(i)
                if (lw > widest) widest = lw
            }
            val wDpRaw = widest / scale
            if (hasMaxW) min(wDpRaw, maxWidthDp) else wDpRaw
        }
        val hDp = sl.lineCount.coerceAtLeast(1) * naturalLineHDp
        return packFloats(wDp, hDp)
    }

    private fun lineMetrics(face: Typeface, fontSizeDp: Float): FloatArray {
        paint.textSize = fontSizeDp
        paint.typeface = face
        val fm = paint.fontMetrics
        val ascent = round(-fm.ascent * density) / density
        val descent = round(fm.descent * density) / density
        return floatArrayOf(ascent, descent, (ascent + descent).coerceAtLeast(1f))
    }

    private fun packFloats(w: Float, h: Float): Long {
        val wb = java.lang.Float.floatToRawIntBits(w).toLong() and 0xFFFFFFFFL
        val hb = java.lang.Float.floatToRawIntBits(h).toLong() and 0xFFFFFFFFL
        return (wb shl 32) or hb
    }
}

private fun parseCssColorOrNull(raw: String?): Int? {
    if (raw.isNullOrBlank()) return null
    val s = raw.trim()
    return try {
        Color.parseColor(s)
    } catch (_: Throwable) {
        null
    }
}

internal data class BakeDecodedImage(
    val bitmap: Bitmap?,
    val naturalWidthDp: Float,
    val naturalHeightDp: Float,
    val svgXml: String? = null,
    val animatedFrames: BakeAnimatedFrames? = null,
    val animatedDrawable: Drawable? = null,
    val animatedBytes: ByteArray? = null,
)

internal object BakeImageLoader {
    val bitmapCache = object : LruCache<String, Bitmap>(96) {}
    val svgXmlCache = object : LruCache<String, String>(96) {}
    val animatedFramesCache = object : LruCache<String, BakeAnimatedFrames>(24 * 1024) {
        override fun sizeOf(key: String, value: BakeAnimatedFrames): Int = value.byteSizeKb
    }
    val animatedBytesCache = object : LruCache<String, ByteArray>(8 * 1024) {
        override fun sizeOf(key: String, value: ByteArray): Int = (value.size / 1024).coerceAtLeast(1)
    }
    val naturalSizeCache = ConcurrentHashMap<String, Pair<Float, Float>>()
    val pool = Executors.newFixedThreadPool(4)
    val mainHandler = Handler(Looper.getMainLooper())

    private val currentColorRegex = Regex("currentColor", RegexOption.IGNORE_CASE)
    private val svgTagRegex = Regex("<svg\\b([^>]*)>", RegexOption.IGNORE_CASE)
    private val rootColorAttrRegex = Regex("(^|\\s)color\\s*=", RegexOption.IGNORE_CASE)
    private val widthAttrRegex = Regex("\\bwidth\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val heightAttrRegex = Regex("\\bheight\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val viewBoxAttrRegex = Regex("\\bviewBox\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)

    fun isSvgUri(src: String): Boolean {
        if (src.startsWith("data:image/svg+xml", ignoreCase = true)) return true
        val stripped = src.substringBefore('?').substringBefore('#')
        return stripped.endsWith(".svg", ignoreCase = true)
    }

    fun isSvgBytes(bytes: ByteArray): Boolean {
        var i = 0
        while (i < bytes.size && i < 64) {
            val b = bytes[i].toInt() and 0xFF
            if (b != ' '.code && b != '\t'.code && b != '\n'.code && b != '\r'.code && b != 0xEF && b != 0xBB && b != 0xBF) {
                break
            }
            i++
        }
        if (i >= bytes.size) return false
        val head = String(bytes, i, min(bytes.size - i, 128), Charsets.UTF_8).trimStart()
        return head.startsWith("<svg", ignoreCase = true) || head.startsWith("<?xml", ignoreCase = true)
    }

    fun substituteCurrentColor(xml: String, colorArgb: Int): String {
        val a = (colorArgb ushr 24) and 0xFF
        val r = (colorArgb ushr 16) and 0xFF
        val g = (colorArgb ushr 8) and 0xFF
        val b = colorArgb and 0xFF
        val css = if (a >= 255) {
            String.format(Locale.US, "#%02X%02X%02X", r, g, b)
        } else {
            String.format(Locale.US, "rgba(%d,%d,%d,%.3f)", r, g, b, a / 255.0)
        }
        // Inject the inherited root `color` on `<svg>` instead of globally replacing `currentColor`,
        // so descendant elements with their own CSS/inline `color="..."` (e.g. `styled_svg` from
        // `bake-core` on `<g>`/`<path>`/`<rect>`/`<circle>`) keep per-element `currentColor`
        // resolution inside `bake-svg`.
        val match = svgTagRegex.find(xml) ?: return currentColorRegex.replace(xml, css)
        val attrs = match.groupValues[1]
        if (rootColorAttrRegex.containsMatchIn(attrs)) return xml
        val selfClosing = attrs.trimEnd().endsWith("/")
        val insertPos = if (selfClosing) match.range.last - 1 else match.range.last
        return xml.substring(0, insertPos) + " color=\"$css\"" + xml.substring(insertPos)
    }

    fun parseSvgNaturalSize(xml: String): Pair<Float, Float>? {
        val tagAttrs = svgTagRegex.find(xml)?.groupValues?.getOrNull(1) ?: return null
        val wStr = widthAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        val hStr = heightAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        val wVal = parseSvgDim(wStr)
        val hVal = parseSvgDim(hStr)
        if (wVal != null && hVal != null && wVal > 0f && hVal > 0f) {
            return wVal to hVal
        }
        val vb = viewBoxAttrRegex.find(tagAttrs)?.groupValues?.getOrNull(1)?.trim()
        if (!vb.isNullOrEmpty()) {
            val parts = vb.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }
            if (parts.size >= 4) {
                val vw = parts[2].toFloatOrNull()
                val vh = parts[3].toFloatOrNull()
                if (vw != null && vh != null && vw > 0f && vh > 0f) {
                    return vw to vh
                }
            }
        }
        return null
    }

    private fun parseSvgDim(raw: String?): Float? {
        if (raw.isNullOrBlank() || raw.endsWith("%")) return null
        val cleaned = raw.lowercase(Locale.US)
            .removeSuffix("px")
            .removeSuffix("pt")
            .trim()
        return cleaned.toFloatOrNull()?.takeIf { it.isFinite() && it > 0f }
    }

    fun percentDecodeUtf8(input: String): String {
        val out = ByteArrayOutputStream(input.length)
        var i = 0
        while (i < input.length) {
            val ch = input[i]
            if (ch == '%' && i + 2 < input.length) {
                val hi = Character.digit(input[i + 1], 16)
                val lo = Character.digit(input[i + 2], 16)
                if (hi >= 0 && lo >= 0) {
                    out.write((hi shl 4) or lo)
                    i += 3
                    continue
                }
            }
            if (ch.code < 0x80) {
                out.write(ch.code)
            } else {
                out.write(ch.toString().toByteArray(Charsets.UTF_8))
            }
            i++
        }
        return out.toString(Charsets.UTF_8.name())
    }

    fun decodeSvgDataUri(src: String): String? {
        val comma = src.indexOf(',')
        if (comma < 0) return null
        val meta = src.substring(0, comma).lowercase(Locale.US)
        val payload = src.substring(comma + 1)
        return try {
            if (meta.contains(";base64")) {
                String(Base64.decode(payload, Base64.DEFAULT), Charsets.UTF_8)
            } else {
                percentDecodeUtf8(payload)
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun rasterizeSvg(
        xml: String,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
    ): BakeDecodedImage? {
        val nat = parseSvgNaturalSize(xml)
        val natW = nat?.first ?: 0f
        val natH = nat?.second ?: 0f
        val rw = when {
            targetWPx > 0 -> targetWPx.coerceIn(1, 2048)
            natW > 0f -> (natW * density).roundToInt().coerceIn(1, 1024)
            else -> (256 * density).roundToInt().coerceIn(1, 512)
        }
        val rh = when {
            targetHPx > 0 -> targetHPx.coerceIn(1, 2048)
            natH > 0f -> (natH * density).roundToInt().coerceIn(1, 1024)
            else -> (256 * density).roundToInt().coerceIn(1, 512)
        }
        val dpr = density.coerceAtLeast(1f)
        val cssW = rw.toFloat() / dpr
        val cssH = rh.toFloat() / dpr
        val bytes = try {
            BakeNativeRootView.rasterizeSvgViewport(xml, rw, rh, cssW, cssH, dpr)
        } catch (_: Throwable) {
            null
        } ?: return null
        if (bytes.size < rw * rh * 4) return null
        val bmp = Bitmap.createBitmap(rw, rh, Bitmap.Config.ARGB_8888)
        bmp.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
        val outNatW = if (natW > 0f) natW else (rw.toFloat() / density)
        val outNatH = if (natH > 0f) natH else (rh.toFloat() / density)
        return BakeDecodedImage(bmp, outNatW, outNatH, xml)
    }

    fun readBundledBytes(
        context: Context,
        relPath: String,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ): ByteArray? {
        if (bundleDir != null) {
            val candidates = if (relPath.startsWith("assets/")) {
                listOf(File(bundleDir, relPath))
            } else {
                listOf(File(bundleDir, "assets/$relPath"), File(bundleDir, relPath))
            }
            for (f in candidates) {
                if (f.isFile) {
                    runCatching { f.readBytes() }.getOrNull()?.let { return it }
                }
            }
        }
        val prefix = bundleAssetPrefix?.trimEnd('/')
        val assetCandidates = ArrayList<String>(4)
        if (!prefix.isNullOrEmpty()) {
            if (!relPath.startsWith("assets/")) {
                assetCandidates.add("$prefix/assets/$relPath")
            }
            assetCandidates.add("$prefix/$relPath")
        }
        if (!relPath.startsWith("assets/")) {
            assetCandidates.add("assets/$relPath")
        }
        assetCandidates.add(relPath)
        for (path in assetCandidates) {
            try {
                context.assets.open(path).use { return it.readBytes() }
            } catch (_: Throwable) {
            }
        }
        return null
    }

    fun decodeBytes(
        bytes: ByteArray,
        src: String,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
        decodeAnimated: Boolean = true,
    ): BakeDecodedImage? {
        if (isSvgUri(src) || isSvgBytes(bytes)) {
            val xml = String(bytes, Charsets.UTF_8)
            return rasterizeSvg(xml, targetWPx, targetHPx, density)
        }
        if (decodeAnimated) {
            if (BakeAnimatedImageDecoder.isApng(bytes)) {
                BakeAnimatedImageDecoder.decodeApng(bytes)?.let { anim ->
                    return BakeDecodedImage(
                        bitmap = anim.frames[0].bitmap,
                        naturalWidthDp = anim.width.toFloat(),
                        naturalHeightDp = anim.height.toFloat(),
                        svgXml = null,
                        animatedFrames = anim,
                    )
                }
            }
            val animDrawable = BakeAnimatedImageDecoder.decodeAnimatedGifOrWebp(bytes)
            if (animDrawable != null && animDrawable.intrinsicWidth > 0 && animDrawable.intrinsicHeight > 0) {
                return BakeDecodedImage(
                    bitmap = null,
                    naturalWidthDp = animDrawable.intrinsicWidth.toFloat(),
                    naturalHeightDp = animDrawable.intrinsicHeight.toFloat(),
                    svgXml = null,
                    animatedDrawable = animDrawable,
                    animatedBytes = bytes,
                )
            }
        }
        val bmp = if (Build.VERSION.SDK_INT >= 28) {
            runCatching {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            }.getOrNull()
        } else {
            null
        } ?: run {
            val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            val orient = runCatching {
                ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            val m = Matrix()
            when (orient) {
                ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
                ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
                ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { m.postScale(-1f, 1f); m.postRotate(270f) }
                ExifInterface.ORIENTATION_TRANSVERSE -> { m.postScale(-1f, 1f); m.postRotate(90f) }
            }
            if (!m.isIdentity) {
                Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
            } else {
                raw
            }
        }
        return BakeDecodedImage(
            bitmap = bmp,
            naturalWidthDp = bmp.width.toFloat(),
            naturalHeightDp = bmp.height.toFloat(),
            svgXml = null,
        )
    }

    fun decodeLocal(
        context: Context,
        src: String,
        bundleAssetPrefix: String?,
        bundleDir: File?,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
        decodeAnimated: Boolean = true,
    ): BakeDecodedImage? {
        return try {
            when {
                src.startsWith("data:image/svg+xml", ignoreCase = true) -> {
                    val xml = decodeSvgDataUri(src) ?: return null
                    rasterizeSvg(xml, targetWPx, targetHPx, density)
                }
                src.startsWith("data:", ignoreCase = true) -> {
                    val idx = src.indexOf(";base64,", ignoreCase = true)
                    if (idx >= 0) {
                        val b64 = src.substring(idx + 8)
                        val bytes = Base64.decode(b64, Base64.DEFAULT)
                        decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                    } else null
                }
                src.startsWith("file://") -> {
                    val f = File(src.removePrefix("file://"))
                    if (!f.isFile) null else decodeBytes(f.readBytes(), src, targetWPx, targetHPx, density, decodeAnimated)
                }
                src.startsWith("asset://") -> {
                    val name = src.removePrefix("asset://").trimStart('/')
                    val bytes = readBundledBytes(context, name, bundleAssetPrefix, bundleDir) ?: return null
                    decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                }
                else -> {
                    val clean = src.trimStart('/')
                    val bytes = readBundledBytes(context, clean, bundleAssetPrefix, bundleDir)
                        ?: runCatching { File(src).takeIf { it.isFile }?.readBytes() }.getOrNull()
                        ?: return null
                    decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                }
            }
        } catch (_: Throwable) {
            null
        }
    }
}

internal fun restoreOverflowBounds(host: View, info: AccessibilityNodeInfo) {
    // Android clips node bounds against every ancestor, even overflow-visible
    // anchors with zero height. Restore only the painted, on-screen portion.
    val bounds = Rect()
    // Services that include non-important views can still visit an aria-hidden subtree.
    // Never expose its rows as visible targets or restore their overflow bounds.
    var ancestor: View? = host
    while (ancestor != null) {
        if (ancestor.importantForAccessibility == View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS) {
            info.isVisibleToUser = false
            info.setBoundsInScreen(bounds)
            if (Build.VERSION.SDK_INT >= 34) info.setBoundsInWindow(bounds)
            return
        }
        ancestor = ancestor.parent as? View
    }
    info.getBoundsInScreen(bounds)
    if (bounds.isEmpty && host.isShown && host.alpha > 0f) {
        bounds.setEmpty()
        // Accessibility services prune zero-sized containers before visiting
        // their children. Include the overflow of an unclipped anchor.
        if (host is BakeView && host !is BakeScroll && !host.box.overflowClip &&
            (host.width == 0 || host.height == 0)) {
            val childBounds = Rect()
            for (i in 0 until host.childCount) {
                val child = host.getChildAt(i)
                if (child.isShown && child.alpha > 0f && child.getGlobalVisibleRect(childBounds)) {
                    bounds.union(childBounds)
                }
            }
        } else if (!host.getGlobalVisibleRect(bounds)) {
            bounds.setEmpty()
        }
        var parent = host.parent
        while (!bounds.isEmpty && parent is BakeView) {
            if (parent.box.overflowClip || parent is BakeScroll) {
                val clip = Rect()
                if (!parent.getGlobalVisibleRect(clip) || !bounds.intersect(clip)) {
                    bounds.setEmpty()
                    break
                }
            }
            parent = parent.parent
        }
        if (!bounds.isEmpty) {
            if (host.width == 0 || host.height == 0) info.isVisibleToUser = true
            if (Build.VERSION.SDK_INT >= 34) info.setBoundsInWindow(bounds)
            val origin = IntArray(2)
            host.rootView.getLocationOnScreen(origin)
            bounds.offset(origin[0], origin[1])
            info.setBoundsInScreen(bounds)
        }
    }
}

open class BakeView(context: Context) : ViewGroup(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    internal val box = BakeBoxVisual()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }
    private var bgImgDrawer: BakeBackgroundImageDrawer? = null
    internal var effectsOverlay: BakeEffectsOverlay? = null
    internal var backdropBlur: BakeBackdropBlurState? = null

    internal fun setBackdropBlurRadius(radiusDp: Float) {
        if (radiusDp <= 0.05f) {
            if (backdropBlur != null) {
                backdropBlur = null
                updateWillNotDraw()
                invalidate()
            }
            return
        }
        val state = backdropBlur
        if (state == null) {
            backdropBlur = BakeBackdropBlurState(radiusDp)
            updateWillNotDraw()
            invalidate()
        } else if (state.radiusDp != radiusDp) {
            state.radiusDp = radiusDp
            invalidate()
        }
    }

    internal fun applyEffectsBitmap(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
        suppressChildren: Boolean,
    ) {
        val ov = effectsOverlay ?: BakeEffectsOverlay().also { effectsOverlay = it }
        ov.update(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba, suppressChildren,
        )
        if (elevation != 0f) elevation = 0f
        updateWillNotDraw()
        invalidate()
        (parent as? View)?.invalidate()
    }

    internal fun clearEffectsBitmap() {
        val ov = effectsOverlay ?: return
        if (ov.clear()) {
            updateWillNotDraw()
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        // Anonymous containers have no accessibility delegate.
        restoreOverflowBounds(this, info)
    }

    // Leave generic views that expose nothing out of the tree, as Chromium does (BakeA11yPrune).
    override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
        val from = outChildren.size
        super.addChildrenForAccessibility(outChildren)
        BakeA11yPrune.dropInert(outChildren, from)
    }

    private var overflowTarget: BakeView? = null

    // ViewGroup ignores touches outside a child's frame. If no regular child took
    // the down, let an unclipped anchor dispatch it to its overflowing children.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (dispatchOverflowTouch(event)) return true
        if (event.actionMasked == MotionEvent.ACTION_DOWN &&
            (event.x < 0 || event.x >= width || event.y < 0 || event.y >= height)) return false
        return super.onTouchEvent(event)
    }

    internal fun dispatchOverflowTouch(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            overflowTarget = null
            for (i in childCount - 1 downTo 0) {
                val child = getChildAt(i) as? BakeView ?: continue
                if (child is BakeScroll || child.box.overflowClip || child.visibility != VISIBLE || child.childCount == 0) continue
                val x = event.x + scrollX - child.x
                val y = event.y + scrollY - child.y
                if (x >= 0 && x < child.width && y >= 0 && y < child.height) continue
                if (child.containsOverflowPoint(x, y) && child.dispatchOverflow(event, x, y)) {
                    overflowTarget = child
                    return true
                }
            }
        } else {
            overflowTarget?.let { child ->
                if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) overflowTarget = null
                child.dispatchOverflow(event, event.x + scrollX - child.x, event.y + scrollY - child.y)
                return true
            }
        }
        return false
    }

    // A pointer listener runs before onTouchEvent and can consume even an out-of-bounds
    // down. Never dispatch a speculative touch to a branch that the pointer missed.
    private fun containsOverflowPoint(x: Float, y: Float): Boolean {
        for (i in childCount - 1 downTo 0) {
            val child = getChildAt(i)
            if (child.visibility != VISIBLE) continue
            val cx = x + scrollX - child.x
            val cy = y + scrollY - child.y
            if (cx >= 0 && cx < child.width && cy >= 0 && cy < child.height) return true
            if (child is BakeView && child !is BakeScroll && !child.box.overflowClip &&
                child.containsOverflowPoint(cx, cy)) return true
        }
        return false
    }

    private fun dispatchOverflow(event: MotionEvent, x: Float, y: Float): Boolean {
        val local = MotionEvent.obtain(event)
        local.setLocation(x, y)
        val handled = dispatchTouchEvent(local)
        local.recycle()
        return handled
    }

    internal fun currentBackgroundArgb(): Int? = if (box.hasBg) box.bgArgb else null

    internal fun copyCornerRadii(out: FloatArray): Boolean {
        if (!box.hasAnyRadius || out.size < 8) return false
        System.arraycopy(box.radii, 0, out, 0, 8)
        return true
    }

    internal fun applyBackgroundImage(
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean = true,
        heightAuto: Boolean = true,
        widthPct: Float = 0f,
        widthPx: Float = 0f,
        heightPct: Float = 0f,
        heightPx: Float = 0f,
        posXPct: Float = 0f,
        posXPx: Float = 0f,
        posYPct: Float = 0f,
        posYPx: Float = 0f,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ) {
        if (url.isEmpty() && bgImgDrawer == null) return
        val drawer = bgImgDrawer ?: BakeBackgroundImageDrawer().also { bgImgDrawer = it }
        drawer.apply(
            this, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        ) {
            updateWillNotDraw()
            invalidate()
        }
    }

    init {
        setWillNotDraw(true)
        clipChildren = false
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!isLaidOut && frameR > frameL && frameB > frameT) {
            val pageContainer = parent as? BakePageContainer
            if (pageContainer != null) {
                pageContainer.layoutPageView(this, frameL, frameT, frameR, frameB)
            } else {
                layout(frameL, frameT, frameR, frameB)
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val pageContainer = parent as? BakePageContainer
        if (pageContainer == null && isLaidOut && frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) {
            return
        }
        val moved = frameL != l || frameT != t
        val resized = (frameR - frameL) != (r - l) || (frameB - frameT) != (b - t)
        frameL = l
        frameT = t
        frameR = r
        frameB = b
        if (pageContainer != null) {
            pageContainer.layoutPageView(this, l, t, r, b)
        } else {
            layout(l, t, r, b)
        }
        if (resized) {
            BakeStickyHelper.reapplyPivot(this)
            if (box.gradStopCount >= 2) {
                box.invalidateGradient()
                invalidate()
            }
        }
        if (moved) {
            (parent as? View)?.invalidate()
        }
        if (groupAlpha != 255 && (moved || resized)) {
            invalidate()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        val prevOverflowClip = box.overflowClip
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        // dispatchDraw clips overflowClip views once at the container level; keeping clipChildren=false
        // avoids Android HWUI forcing a per-child RenderNode clipToBounds scissor that breaks Skia batching.
        clipChildren = false
        if (prevOverflowClip != overflowClip && alpha < 1f) {
            groupAlpha = 255
            if (alpha == opacity) {
                // View.setAlpha short-circuits when the value is unchanged; toggle through 1f so
                // Android re-evaluates onSetAlpha and switches between groupAlpha and RenderNode alpha.
                alpha = 1f
            }
            alpha = opacity
        } else if (alpha != opacity) {
            alpha = opacity
        }
        if (elevation != elevationPx) elevation = elevationPx
        val tz = if (zIndex == 0 && BakeStickyHelper.hasActiveSticky(this)) {
            BakeStickyHelper.stickyMinZPx(this)
        } else {
            zIndex.toFloat()
        }
        if (translationZ != tz) translationZ = tz
        updateWillNotDraw()
        if (box.hasDrawableContent || overflowClip) {
            invalidate()
        }
    }

    fun applyGradient(
        angleDeg: Float,
        stopCount: Int,
        c0: Int,
        c1: Int,
        c2: Int,
        c3: Int,
        s0: Float,
        s1: Float,
        s2: Float,
        s3: Float,
    ) {
        if (!box.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)) return
        updateWillNotDraw()
        invalidate()
    }

    internal fun applyShadow(
        colorArgb: Int,
        offsetXPx: Float,
        offsetYPx: Float,
        radiusPx: Float,
        opacity: Float,
    ) {
        if (!box.applyShadow(colorArgb, offsetXPx, offsetYPx, radiusPx, opacity)) return
        if (box.hasShadow && elevation != 0f) elevation = 0f
        updateWillNotDraw()
        invalidate()
        (parent as? View)?.invalidate()
    }

    // Android's implicit alpha layer ends at the view bounds, even with clipChildren=false.
    // Composite the group once in the parent clip so overflowing children remain visible.
    private var groupAlpha = 255

    override fun onSetAlpha(alpha: Int): Boolean {
        if ((alpha == 0 || box.overflowClip) && effectsOverlay?.isActive != true) {
            if (groupAlpha != 255) {
                groupAlpha = 255
                updateWillNotDraw()
                invalidate()
            }
            return false
        }
        if (groupAlpha != alpha) {
            groupAlpha = alpha
            updateWillNotDraw()
            invalidate()
        }
        return true
    }

    // View reports alpha × transitionAlpha to onSetAlpha only while it is below 1, and never
    // reports it again when the transition alpha returns to 1: a Fade would leave the group
    // composited at its first frame's alpha (a blank screen after zoom).
    override fun setTransitionAlpha(alpha: Float) {
        super.setTransitionAlpha(alpha)
        val restingAlpha = (this.alpha * 255).roundToInt()
        if (alpha >= 1f && groupAlpha != 255 && groupAlpha != restingAlpha) {
            onSetAlpha(restingAlpha)
            invalidate()
        }
    }

    override fun draw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this) || groupAlpha == 0) return
        if (groupAlpha == 255) {
            super.draw(canvas)
            return
        }
        val ov = effectsOverlay?.takeIf { it.isActive }
        val save = if (ov != null && (box.overflowClip || childCount == 0 || ov.suppressChildren)) {
            canvas.saveLayerAlpha(
                -ov.outsetLeftPx,
                -ov.outsetTopPx,
                width.toFloat() + ov.outsetRightPx,
                height.toFloat() + ov.outsetBottomPx,
                groupAlpha,
            )
        } else if (box.overflowClip || childCount == 0) {
            canvas.saveLayerAlpha(null, groupAlpha)
        } else {
            // On a recording canvas getClipBounds() only covers this view's display list.
            val p = parent as? View
            val x0 = (p?.scrollX ?: 0) - x
            val y0 = (p?.scrollY ?: 0) - y
            val left = min(if (ov != null) -ov.outsetLeftPx else 0f, x0)
            val top = min(if (ov != null) -ov.outsetTopPx else 0f, y0)
            val right = max(width.toFloat() + (ov?.outsetRightPx ?: 0f), x0 + (p?.width ?: 0))
            val bottom = max(height.toFloat() + (ov?.outsetBottomPx ?: 0f), y0 + (p?.height ?: 0))
            canvas.saveLayerAlpha(left, top, right, bottom, groupAlpha)
        }
        super.draw(canvas)
        canvas.restoreToCount(save)
    }

    private var transitionGroupOverride: Boolean? = null

    override fun setTransitionGroup(isTransitionGroup: Boolean) {
        transitionGroupOverride = isTransitionGroup
        super.setTransitionGroup(isTransitionGroup)
    }

    /**
     * Android's [ViewGroup.isTransitionGroup] only treats a container as a visual unit when
     * [getBackground] is non-null (or an explicit override is set). Because [BakeView] paints CSS
     * backgrounds, gradients, borders, shadows, and effects directly in [onDraw], report `true`
     * whenever this view draws visual content so [android.transition.Fade] and AndroidX transitions
     * fade container backgrounds instead of skipping them and snapping them opaque on frame 0.
     */
    override fun isTransitionGroup(): Boolean {
        transitionGroupOverride?.let { return it }
        return super.isTransitionGroup() ||
            box.hasDrawableContent ||
            bgImgDrawer?.hasBitmap == true ||
            effectsOverlay?.isActive == true ||
            backdropBlur != null
    }

    private fun updateWillNotDraw() {
        val needsDraw = groupAlpha != 255 ||
            box.hasDrawableContent ||
            bgImgDrawer?.hasBitmap == true ||
            effectsOverlay?.isActive == true ||
            backdropBlur != null
        if (willNotDraw() == needsDraw) {
            setWillNotDraw(!needsDraw)
        }
    }

    internal fun frameWidthPx(): Int = max(0, frameR - frameL)

    internal fun frameHeightPx(): Int = max(0, frameB - frameT)

    internal fun reapplyLastFrame() {
        val pageContainer = parent as? BakePageContainer
        if (pageContainer != null) {
            pageContainer.layoutPageView(this, frameL, frameT, frameR, frameB)
        } else {
            layout(frameL, frameT, frameR, frameB)
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        // Core positions children directly via setFrame.
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (effectsOverlay?.suppressChildren == true) return
        if (box.overflowClip && width > 0 && height > 0) {
            val save = canvas.save()
            val sx = scrollX.toFloat()
            val sy = scrollY.toFloat()
            box.clipChildren(canvas, sx, sy, width.toFloat(), height.toFloat())
            super.dispatchDraw(canvas)
            canvas.restoreToCount(save)
        } else {
            super.dispatchDraw(canvas)
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val ov = effectsOverlay
        if (ov != null && ov.isActive) {
            backdropBlur?.draw(canvas, box, w, h)
            ov.draw(canvas)
            bgImgDrawer?.draw(canvas, box, w, h, resources.displayMetrics.density)
            return
        }
        box.drawShadow(canvas, w, h)
        backdropBlur?.draw(canvas, box, w, h)
        box.drawBackground(canvas, w, h)
        bgImgDrawer?.draw(canvas, box, w, h, resources.displayMetrics.density)
        box.drawBorder(canvas, w, h)
    }
}

class BakeText(context: Context) : View(context), BakeFramedView {
    private companion object {
        // Solid paint lets Skia vary edge coverage with the foreground luminance.
        // A single texel supplies the color independently of the antialiased glyph mask.
        val textColors = object : LruCache<Int, BitmapShader>(64) {
            override fun create(rgb: Int): BitmapShader {
                val pixel = Bitmap.createBitmap(intArrayOf(rgb), 1, 1, Bitmap.Config.ARGB_8888)
                return BitmapShader(pixel, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            }
        }
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    private val box = BakeBoxVisual()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }
    private var bgImgDrawer: BakeBackgroundImageDrawer? = null
    internal var effectsOverlay: BakeEffectsOverlay? = null
    private var fontFamilies: List<String> = emptyList()
    private var fontFamilyCsv: String = ""
    private var fontSynthesis: Int = FONT_SYNTHESIS_ALL
    private var textShadows: List<BakeTextShadow> = emptyList()
    private var textShadowSpec: String = ""
    private var resolvedFamilyName: String? = null
    private var resolvedRuns: List<BakeFontRun>? = null
    private var shadowPaint: TextPaint? = null
    private var runPaint: TextPaint? = null
    private var inlineFragmentRects: FloatArray? = null
    private var inlineFragmentTexts: Array<String>? = null

    internal fun setInlineFragments(rects: FloatArray?, texts: Array<String>?) {
        if (rects == null || texts == null || texts.isEmpty() || rects.size < texts.size * 8) {
            if (inlineFragmentTexts != null) {
                inlineFragmentRects = null
                inlineFragmentTexts = null
                invalidate()
            }
            return
        }
        inlineFragmentRects = rects
        inlineFragmentTexts = texts
        invalidate()
    }

    internal fun applyEffectsBitmap(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
    ) {
        val ov = effectsOverlay ?: BakeEffectsOverlay().also { effectsOverlay = it }
        ov.update(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba, suppressChildren = false,
        )
        if (elevation != 0f) elevation = 0f
        invalidate()
        (parent as? View)?.invalidate()
    }

    internal fun clearEffectsBitmap() {
        val ov = effectsOverlay ?: return
        if (ov.clear()) {
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    internal fun applyTextExtras(
        fontFamilyCsv: String,
        fontSynthesis: Int,
        textShadowSpec: String,
    ) {
        val famChanged = this.fontFamilyCsv != fontFamilyCsv
        val synthChanged = this.fontSynthesis != fontSynthesis
        val shadowChanged = this.textShadowSpec != textShadowSpec
        if (!famChanged && !synthChanged && !shadowChanged) return
        if (famChanged) {
            this.fontFamilyCsv = fontFamilyCsv
            this.fontFamilies = parseCssFamilyList(fontFamilyCsv)
        }
        if (synthChanged) {
            this.fontSynthesis = fontSynthesis
        }
        if (shadowChanged) {
            this.textShadowSpec = textShadowSpec
            this.textShadows = parseBakeTextShadows(textShadowSpec, density)
        }
        if (famChanged || synthChanged) {
            refreshResolvedFont()
            layoutDirty = true
            directMeasuredWidthPx = -1
        }
        invalidate()
        if (shadowChanged) (parent as? View)?.invalidate()
    }

    private fun refreshResolvedFont() {
        val w = if (lastWeight > 0) lastWeight else 400
        val resolved = if (fontFamilies.isNotEmpty()) {
            BakeFontRegistry.resolve(fontFamilies, w, lastItalic, fontSynthesis, textValue)
        } else {
            null
        }
        if (resolved != null) {
            resolvedFamilyName = resolved.family
            resolvedRuns = resolved.runs
            paint.typeface = resolved.primaryTypeface
        } else {
            resolvedFamilyName = null
            resolvedRuns = null
            paint.typeface = BakeTypefaceCache.getForText(textValue, w, lastItalic, fontSynthesis)
        }
    }
    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null

    private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        hinting = Paint.HINTING_OFF
        val cfgLocales = context.resources.configuration.locales
        if (!cfgLocales.isEmpty) {
            textLocale = cfgLocales[0]
        }
    }
    var textValue: String = ""
        private set
    private var maxLines: Int = 0
    private var textAlign: Int = 0
    private var textOverflow: Int = 0
    private var textDirection: Int = 0
    private var lineHeightPx: Float = 0f
    private var insetTopPx: Float = 0f
    private var insetRightPx: Float = 0f
    private var insetBottomPx: Float = 0f
    private var insetLeftPx: Float = 0f
    private var lastArgb: Int = 0
    private var lastFontSizePx: Float = -1f
    private var lastWeight: Int = -1
    private var lastItalic: Boolean = false
    private var lastTextDecoration: Int = -1
    private var lastLetterSpacingPx: Float = Float.NaN
    private var hasAppliedText: Boolean = false
    private val density: Float = context.resources.displayMetrics.density
    private var staticLayout: StaticLayout? = null
    private var layoutWidthPx: Int = -1
    private var layoutDirty: Boolean = true
    private var canUseDirectSingleLine: Boolean = false
    private var measuredDirectW: Float = 0f
    private var directMeasuredWidthPx: Int = -1
    internal var explicitA11yLabel: String? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.className = "android.widget.TextView"
        if (textValue.isNotEmpty()) {
            info.text = textValue
            if (info.contentDescription.isNullOrEmpty()) {
                info.contentDescription = textValue
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val newW = max(0, r - l)
        val resized = (frameR - frameL) != newW || (frameB - frameT) != max(0, b - t)
        if (newW != layoutWidthPx) layoutDirty = true
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == newW && height == max(0, b - t)) {
            return
        }
        val moved = frameL != l || frameT != t
        frameL = l
        frameT = t
        frameR = r
        frameB = b
        layout(l, t, r, b)
        if (resized) {
            box.invalidateGradient()
            invalidate()
        }
        BakeStickyHelper.reapplyPivot(this)
        if (moved) (parent as? View)?.invalidate()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        if (alpha != opacity) alpha = opacity
        if (elevation != elevationPx) elevation = elevationPx
        val tz = if (zIndex == 0 && BakeStickyHelper.hasActiveSticky(this)) {
            BakeStickyHelper.stickyMinZPx(this)
        } else {
            zIndex.toFloat()
        }
        if (translationZ != tz) translationZ = tz
        invalidate()
    }

    internal fun applyGradient(
        angleDeg: Float,
        stopCount: Int,
        c0: Int,
        c1: Int,
        c2: Int,
        c3: Int,
        s0: Float,
        s1: Float,
        s2: Float,
        s3: Float,
    ) {
        if (box.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)) {
            invalidate()
        }
    }

    internal fun applyShadow(
        colorArgb: Int,
        offsetXPx: Float,
        offsetYPx: Float,
        radiusPx: Float,
        opacity: Float,
    ) {
        if (box.applyShadow(colorArgb, offsetXPx, offsetYPx, radiusPx, opacity)) {
            if (box.hasShadow && elevation != 0f) elevation = 0f
            invalidate()
            (parent as? View)?.invalidate()
        }
    }

    internal fun applyBackgroundImage(
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean = true,
        heightAuto: Boolean = true,
        widthPct: Float = 0f,
        widthPx: Float = 0f,
        heightPct: Float = 0f,
        heightPx: Float = 0f,
        posXPct: Float = 0f,
        posXPx: Float = 0f,
        posYPct: Float = 0f,
        posYPx: Float = 0f,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ) {
        if (url.isEmpty() && bgImgDrawer == null) return
        val drawer = bgImgDrawer ?: BakeBackgroundImageDrawer().also { bgImgDrawer = it }
        drawer.apply(
            this, url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        ) { invalidate() }
    }

    fun applyText(
        str: String,
        argb: Int,
        fontSizePx: Float,
        weight: Int,
        maxLines: Int,
        textAlign: Int,
        italic: Boolean = false,
        textDecoration: Int = 0,
        textOverflow: Int = 0,
        direction: Int = 0,
        lineHeightPx: Float = 0f,
        letterSpacingPx: Float = 0f,
        insetTopPx: Float = 0f,
        insetRightPx: Float = 0f,
        insetBottomPx: Float = 0f,
        insetLeftPx: Float = 0f,
    ) {
        val textChanged = !hasAppliedText || textValue != str
        val fontChanged = !hasAppliedText ||
            lastFontSizePx != fontSizePx ||
            lastWeight != weight ||
            lastItalic != italic ||
            lastTextDecoration != textDecoration ||
            lastLetterSpacingPx != letterSpacingPx
        val layoutPropsChanged = !hasAppliedText ||
            this.maxLines != maxLines ||
            this.textAlign != textAlign ||
            this.textOverflow != textOverflow ||
            this.textDirection != direction ||
            this.lineHeightPx != lineHeightPx ||
            this.insetTopPx != insetTopPx ||
            this.insetRightPx != insetRightPx ||
            this.insetBottomPx != insetBottomPx ||
            this.insetLeftPx != insetLeftPx
        val colorChanged = !hasAppliedText || lastArgb != argb
        if (!textChanged && !fontChanged && !layoutPropsChanged && !colorChanged) return

        val typefaceNeedsUpdate = !hasAppliedText || textChanged || lastWeight != weight || lastItalic != italic
        hasAppliedText = true
        if (colorChanged) {
            lastArgb = argb
            paint.color = argb
            paint.shader = textColors.get(argb or Color.BLACK)
        }
        if (textChanged) {
            textValue = str
            if (explicitA11yLabel.isNullOrEmpty() && !contentDescription.contentEquals(str)) {
                contentDescription = str
            }
        }
        if (fontChanged) {
            if (lastFontSizePx != fontSizePx) {
                lastFontSizePx = fontSizePx
                paint.textSize = fontSizePx
            }
            if (lastWeight != weight || lastItalic != italic) {
                lastWeight = weight
                lastItalic = italic
            }
            if (lastTextDecoration != textDecoration) {
                lastTextDecoration = textDecoration
            }
            // Paint stores tracking in em. Recompute it when the size changes, too.
            lastLetterSpacingPx = letterSpacingPx
            paint.letterSpacing = if (fontSizePx > 0f) letterSpacingPx / fontSizePx else 0f
        }
        if (typefaceNeedsUpdate) {
            refreshResolvedFont()
        }
        if (layoutPropsChanged) {
            this.maxLines = maxLines
            this.textAlign = textAlign
            this.textOverflow = textOverflow
            this.textDirection = direction
            this.lineHeightPx = lineHeightPx
            this.insetTopPx = insetTopPx
            this.insetRightPx = insetRightPx
            this.insetBottomPx = insetBottomPx
            this.insetLeftPx = insetLeftPx
        }
        if (textChanged || fontChanged || layoutPropsChanged) {
            layoutDirty = true
            directMeasuredWidthPx = -1
        }
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    private fun ensureLayout(availW: Int): StaticLayout {
        val existing = staticLayout
        if (!layoutDirty && existing != null && layoutWidthPx == availW) return existing
        val align = when (textAlign) {
            1 -> Layout.Alignment.ALIGN_CENTER
            2 -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_NORMAL
        }
        val runs = resolvedRuns
        val desiredSource: CharSequence = if (runs != null && runs.size > 1) {
            BakeFontRegistry.toSpannable(textValue, runs)
        } else {
            textValue
        }
        val desiredW = ceil(Layout.getDesiredWidth(desiredSource, paint).toDouble()).toInt()
        val tolPx = (3f * resources.displayMetrics.density).roundToInt().coerceAtLeast(2)
        val contentH = (height - insetTopPx - insetBottomPx).coerceAtLeast(0f)
        val fmSingle = paint.fontMetrics
        val singleLineH = if (lineHeightPx > 0f) lineHeightPx else (fmSingle.descent - fmSingle.ascent).coerceAtLeast(1f)
        val singleLineBox = contentH > 0f && contentH < singleLineH * 1.5f
        val effW = if (maxLines == 1 && textOverflow == 0) {
            max(1, max(availW, desiredW))
        } else if (desiredW > availW && desiredW - availW <= tolPx && (maxLines == 1 || singleLineBox || !textValue.contains(' '))) {
            desiredW
        } else {
            max(1, availW)
        }
        fun buildLayout(src: CharSequence, limitLines: Int, ellipsizeEnd: Boolean): StaticLayout {
            val b = StaticLayout.Builder.obtain(src, 0, src.length, paint, effW)
                .setAlignment(align)
                .setIncludePad(false)
                .setTextDirection(if (textDirection == 1) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR)
            if (lineHeightPx > 0f) {
                val fm = paint.fontMetrics
                val naturalLineH = (fm.descent - fm.ascent).coerceAtLeast(1f)
                // Keep non-negative spacing when StaticLayout will be drawn line-by-line (RTL /
                // justify) so adjacent lines never overlap inside each line's clip strip.
                val extra = if (textDirection == 1 || textAlign == 3) {
                    (lineHeightPx - naturalLineH).coerceAtLeast(0f)
                } else {
                    lineHeightPx - naturalLineH
                }
                b.setLineSpacing(extra, 1f)
            }
            if (textAlign == 3) {
                b.setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
            }
            if (limitLines > 0) {
                b.setMaxLines(limitLines)
                if (ellipsizeEnd) {
                    b.setEllipsize(TextUtils.TruncateAt.END)
                }
            }
            return b.build()
        }
        val clampLines = if (maxLines > 0) maxLines else if (textOverflow == 1) 1 else 0
        val layoutText = if (runs != null && runs.size > 1) textValue else withExplicitHyphenBreaks(textValue)
        val layoutSource: CharSequence = if (runs != null && runs.size > 1) {
            BakeFontRegistry.toSpannable(layoutText, runs)
        } else {
            layoutText
        }
        val sl = if (clampLines > 0 && textOverflow == 1) {
            // Wrap at word boundaries first, then clamp to `clampLines` with a trailing `…`,
            // matching Chromium `-webkit-line-clamp` (and GPUI `wrap_text_lines`).
            val unclamped = buildLayout(layoutSource, 0, false)
            if (unclamped.lineCount <= clampLines) {
                unclamped
            } else {
                val lineStart = unclamped.getLineStart(clampLines - 1)
                val lineEnd = unclamped.getLineEnd(clampLines - 1)
                val prefix = layoutText.substring(0, lineStart)
                var last = layoutText.substring(lineStart, lineEnd).trimEnd('\n', '\r')
                val limitW = effW.toFloat()
                val rtl = textDirection == 1
                while (last.isNotEmpty()) {
                    val candidate = "$last…"
                    val adv = paint.getRunAdvance(candidate, 0, candidate.length, 0, candidate.length, rtl, candidate.length)
                    if (adv <= limitW) break
                    val drop = if (last.length >= 2 && Character.isLowSurrogate(last[last.length - 1]) && Character.isHighSurrogate(last[last.length - 2])) 2 else 1
                    last = last.dropLast(drop)
                }
                val clampedText = "$prefix$last…"
                val clampedSource: CharSequence = if (runs != null && runs.size > 1) {
                    BakeFontRegistry.toSpannable(clampedText, runs)
                } else {
                    clampedText
                }
                buildLayout(clampedSource, clampLines, false)
            }
        } else {
            buildLayout(layoutSource, clampLines, false)
        }
        staticLayout = sl
        layoutWidthPx = availW
        layoutDirty = false
        return sl
    }

    internal fun dumpLineCount(): Int {
        if (textValue.isEmpty()) return 0
        val frags = inlineFragmentTexts
        if (frags != null && frags.isNotEmpty()) return frags.size
        val existing = staticLayout
        if (!layoutDirty && existing != null) return existing.lineCount
        val contentW = max(1, (width.toFloat() - insetLeftPx - insetRightPx).roundToInt())
        return ensureLayout(contentW).lineCount
    }

    internal fun dumpFontFamily(): String = resolvedFamilyName ?: BakeTypefaceCache.currentDefaultFamily()

    private fun lineOrigin(width: Int, advance: Float): Float {
        // Before Android 15, drawText put half the tracking before the first glyph.
        // CSS keeps the leading edge fixed and adds tracking after each glyph.
        val start = if (Build.VERSION.SDK_INT < 35) insetLeftPx - lastLetterSpacingPx * 0.5f else insetLeftPx
        return when (textAlign) {
            1 -> start + (width - advance) * 0.5f
            2 -> start + width - advance
            else -> start
        }
    }

    private val decorationPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    private fun decorationStartX(originX: Float): Float =
        if (Build.VERSION.SDK_INT < 35) originX + lastLetterSpacingPx * 0.5f else originX

    private fun measureMixedRunsAdvance(
        src: CharSequence,
        start: Int,
        end: Int,
        runs: List<BakeFontRun>,
    ): Float {
        val rp = runPaint ?: TextPaint(paint).also { runPaint = it }
        rp.set(paint)
        var total = 0f
        for (run in runs) {
            val rs = max(start, run.start)
            val re = min(end, run.end)
            if (re <= rs) continue
            rp.typeface = run.typeface
            total += rp.getRunAdvance(src, rs, re, rs, re, false, re)
        }
        return total
    }

    private fun drawTextDecorations(
        canvas: Canvas,
        lineX: Float,
        lineWidth: Float,
        baselineY: Float,
    ) {
        if ((lastTextDecoration and 3) == 0 || lineWidth <= 0.5f) return
        val x = decorationStartX(lineX)
        val thick = if (Build.VERSION.SDK_INT >= 29 && paint.underlineThickness > 0f) {
            max(1f, kotlin.math.round(paint.underlineThickness))
        } else {
            max(1f, kotlin.math.round(paint.textSize / 15f))
        }
        decorationPaint.color = lastArgb
        if ((lastTextDecoration and 1) != 0) {
            val ulTop = if (Build.VERSION.SDK_INT >= 29 && paint.underlinePosition > 0f) {
                kotlin.math.round(baselineY + paint.underlinePosition)
            } else {
                kotlin.math.round(baselineY + max(1f, ceil(thick * 0.5f)))
            }
            canvas.drawRect(x, ulTop, x + lineWidth, ulTop + thick, decorationPaint)
        }
        if ((lastTextDecoration and 2) != 0) {
            val stThick = if (Build.VERSION.SDK_INT >= 29 && paint.strikeThruThickness > 0f) {
                max(1f, kotlin.math.round(paint.strikeThruThickness))
            } else {
                thick
            }
            val stTop = if (Build.VERSION.SDK_INT >= 29 && paint.strikeThruPosition != 0f) {
                kotlin.math.round(baselineY + paint.strikeThruPosition)
            } else {
                kotlin.math.round(baselineY - paint.textSize * 0.3f - stThick * 0.5f)
            }
            canvas.drawRect(x, stTop, x + lineWidth, stTop + stThick, decorationPaint)
        }
    }

    private fun drawTextWithShadows(
        canvas: Canvas,
        drawAt: (Canvas, TextPaint, Float, Float) -> Unit,
    ) {
        if (textShadows.isNotEmpty()) {
            val sp = shadowPaint ?: TextPaint(paint).also { shadowPaint = it }
            drawBakeTextShadows(canvas, textShadows, paint, sp, drawAt)
        }
        drawAt(canvas, paint, 0f, 0f)
    }

    private fun drawMixedRunsSegment(
        canvas: Canvas,
        src: CharSequence,
        start: Int,
        end: Int,
        x: Float,
        baselineY: Float,
        basePaint: TextPaint,
        runs: List<BakeFontRun>,
    ) {
        val rp = runPaint ?: TextPaint(basePaint).also { runPaint = it }
        rp.set(basePaint)
        var curX = x
        for (run in runs) {
            val rs = max(start, run.start)
            val re = min(end, run.end)
            if (re <= rs) continue
            rp.typeface = run.typeface
            canvas.drawText(src, rs, re, curX, baselineY, rp)
            curX += rp.getRunAdvance(src, rs, re, rs, re, false, re)
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        val fragRects = inlineFragmentRects
        val fragTexts = inlineFragmentTexts
        if (fragRects != null && fragTexts != null && fragTexts.isNotEmpty() && fragRects.size >= fragTexts.size * 8) {
            val multiFrag = fragTexts.size > 1
            val ov = effectsOverlay
            val hasEffects = ov != null && ov.isActive
            if (hasEffects) {
                ov!!.draw(canvas)
            } else if (!multiFrag) {
                box.drawShadow(canvas, w, h)
                box.drawBackground(canvas, w, h)
                bgImgDrawer?.draw(canvas, box, w, h, density)
            }
            val fm = paint.fontMetrics
            val ascentPx = kotlin.math.round(-fm.ascent)
            val textH = (ascentPx + kotlin.math.round(fm.descent)).coerceAtLeast(1f)
            val lineBoxH = if (lineHeightPx > 0f) lineHeightPx else textH
            for (idx in fragTexts.indices) {
                val base = idx * 8
                val fx = fragRects[base] * density
                val fy = fragRects[base + 1] * density
                val fw = fragRects[base + 2] * density
                val fh = fragRects[base + 3] * density
                val inTop = fragRects[base + 4] * density
                val inLeft = fragRects[base + 7] * density
                if (multiFrag && !hasEffects) {
                    val saveBg = canvas.save()
                    canvas.translate(fx, fy)
                    box.drawBackground(canvas, fw, fh)
                    box.drawBorder(canvas, fw, fh)
                    canvas.restoreToCount(saveBg)
                }
                val txt = fragTexts[idx]
                if (txt.isNotEmpty()) {
                    val baselineY = chromiumBaseline(fy + inTop, lineBoxH, ascentPx, textH)
                    val drawX = fx + inLeft
                    drawTextWithShadows(canvas) { c, p, ox, oy ->
                        c.drawText(txt, drawX + ox, baselineY + oy, p)
                    }
                    if ((lastTextDecoration and 3) != 0) {
                        val segW = paint.getRunAdvance(txt, 0, txt.length, 0, txt.length, false, txt.length)
                        drawTextDecorations(canvas, drawX, segW, baselineY)
                    }
                }
            }
            if (!multiFrag && !hasEffects) box.drawBorder(canvas, w, h)
            return
        }
        val ov = effectsOverlay
        val hasEffects = ov != null && ov.isActive
        if (hasEffects) {
            ov!!.draw(canvas)
        } else {
            box.drawShadow(canvas, w, h)
            box.drawBackground(canvas, w, h)
            bgImgDrawer?.draw(canvas, box, w, h, density)
        }
        if (textValue.isNotEmpty()) {
            val contentW = max(1, (w - insetLeftPx - insetRightPx).roundToInt())
            val contentH = (h - insetTopPx - insetBottomPx).coerceAtLeast(0f)
            val runs = resolvedRuns
            val hasMixedRuns = runs != null && runs.size > 1
            if (directMeasuredWidthPx != contentW) {
                directMeasuredWidthPx = contentW
                if (!hasMixedRuns && textDirection == 0 && textAlign != 3 && textValue.indexOf('\n') < 0 && textValue.indexOf('\r') < 0) {
                    // measureText rounds up to a whole pixel, shifting aligned text.
                    val end = textValue.length
                    val tw = paint.getRunAdvance(textValue, 0, end, 0, end, false, end)
                    val tolPx = (3f * density).roundToInt().coerceAtLeast(2)
                    measuredDirectW = tw
                    canUseDirectSingleLine = tw <= contentW + tolPx || (maxLines == 1 && textOverflow == 0)
                } else {
                    canUseDirectSingleLine = false
                }
            }
            if (canUseDirectSingleLine) {
                val fm = paint.fontMetrics
                // Chromium's content area: ascent and descent each rounded to a device pixel.
                val ascentPx = kotlin.math.round(-fm.ascent)
                val textH = (ascentPx + kotlin.math.round(fm.descent)).coerceAtLeast(1f)
                // One line in its line box; in a taller box (the core centres a single line), the
                // content box is that line's box.
                val lineBoxH = if (lineHeightPx > 0f && contentH <= lineHeightPx) lineHeightPx else contentH
                val baselineY = chromiumBaseline(insetTopPx, lineBoxH, ascentPx, textH)
                val drawX = lineOrigin(contentW, measuredDirectW)
                if (box.overflowClip) {
                    val save = canvas.save()
                    canvas.clipRect(insetLeftPx, insetTopPx, w - insetRightPx, h - insetBottomPx)
                    drawTextWithShadows(canvas) { c, p, ox, oy ->
                        c.drawText(textValue, drawX + ox, baselineY + oy, p)
                    }
                    drawTextDecorations(canvas, drawX, measuredDirectW, baselineY)
                    canvas.restoreToCount(save)
                } else {
                    drawTextWithShadows(canvas) { c, p, ox, oy ->
                        c.drawText(textValue, drawX + ox, baselineY + oy, p)
                    }
                    drawTextDecorations(canvas, drawX, measuredDirectW, baselineY)
                }
                if (!hasEffects) box.drawBorder(canvas, w, h)
                return
            }
            val sl = ensureLayout(contentW)
            val save = canvas.save()
            if (box.overflowClip) {
                canvas.clipRect(insetLeftPx, insetTopPx, w - insetRightPx, h - insetBottomPx)
            }
            val dx = if (sl.width > contentW) {
                when (textAlign) {
                    1 -> (contentW - sl.width) * 0.5f
                    2 -> (contentW - sl.width).toFloat()
                    else -> 0f
                }
            } else {
                0f
            }
            if (textDirection == 0 && textAlign != 3) {
                val fm = paint.fontMetrics
                val ascentPx = kotlin.math.round(-fm.ascent)
                val textH = (ascentPx + kotlin.math.round(fm.descent)).coerceAtLeast(1f)
                val lineStep = if (lineHeightPx > 0f) lineHeightPx else textH
                val src = sl.text
                for (i in 0 until sl.lineCount) {
                    val start = sl.getLineStart(i)
                    var end = sl.getLineEnd(i)
                    while (end > start && (src[end - 1] == '\n' || src[end - 1] == '\r')) {
                        end--
                    }
                    val lineBoxTop = if (sl.lineCount == 1 && contentH > lineStep) insetTopPx else insetTopPx + i * lineStep
                    val lineBoxH = if (sl.lineCount == 1 && contentH > lineStep) contentH else lineStep
                    val baselineY = chromiumBaseline(lineBoxTop, lineBoxH, ascentPx, textH)
                    val hasDecoration = (lastTextDecoration and 3) != 0
                    val advance = when {
                        textAlign == 0 && !hasDecoration -> 0f
                        hasMixedRuns && runs != null && lastLetterSpacingPx != 0f -> {
                            measureMixedRunsAdvance(src, start, sl.getLineVisibleEnd(i), runs)
                        }
                        lastLetterSpacingPx == 0f -> sl.getLineMax(i)
                        else -> {
                            val visibleEnd = sl.getLineVisibleEnd(i)
                            paint.getRunAdvance(src, start, visibleEnd, start, visibleEnd, false, visibleEnd)
                        }
                    }
                    val lineX = lineOrigin(contentW, if (textAlign == 0) 0f else advance)
                    if (hasMixedRuns && runs != null) {
                        drawTextWithShadows(canvas) { c, p, ox, oy ->
                            drawMixedRunsSegment(c, src, start, end, lineX + ox, baselineY + oy, p, runs)
                        }
                    } else if (src.indexOf('\u200B', start).let { it in start until end }) {
                        val cleaned = src.substring(start, end).replace("\u200B", "")
                        drawTextWithShadows(canvas) { c, p, ox, oy ->
                            c.drawText(cleaned, lineX + ox, baselineY + oy, p)
                        }
                    } else {
                        drawTextWithShadows(canvas) { c, p, ox, oy ->
                            c.drawText(src, start, end, lineX + ox, baselineY + oy, p)
                        }
                    }
                    if (hasDecoration) {
                        drawTextDecorations(canvas, lineX, advance, baselineY)
                    }
                }
            } else {
                // RTL / justified text uses StaticLayout for full UAX #9 BiDi reordering, Arabic
                // shaping, and inter-word justification, while placing each line at its exact
                // Chromium baseline (`lineStep`) and subpixel horizontal alignment inside contentWF.
                val fm = paint.fontMetrics
                val ascentPx = kotlin.math.round(-fm.ascent)
                val textH = (ascentPx + kotlin.math.round(fm.descent)).coerceAtLeast(1f)
                val lineStep = if (lineHeightPx > 0f) lineHeightPx else textH
                val contentWF = (w - insetLeftPx - insetRightPx).coerceAtLeast(0f)
                val isRight = (textDirection == 0 && textAlign == 2) || (textDirection == 1 && textAlign == 0)
                val isCenter = textAlign == 1
                for (i in 0 until sl.lineCount) {
                    val lineBoxTop = if (sl.lineCount == 1 && contentH > lineStep) insetTopPx else insetTopPx + i * lineStep
                    val lineBoxH = if (sl.lineCount == 1 && contentH > lineStep) contentH else lineStep
                    val targetBaseline = chromiumBaseline(lineBoxTop, lineBoxH, ascentPx, textH)
                    val lineDy = targetBaseline - sl.getLineBaseline(i).toFloat()
                    val lineDx = when {
                        textAlign == 3 -> 0f
                        isCenter -> contentWF * 0.5f - (sl.getLineLeft(i) + sl.getLineRight(i)) * 0.5f
                        isRight -> contentWF - sl.getLineRight(i)
                        else -> -sl.getLineLeft(i)
                    }
                    val lineSave = canvas.save()
                    canvas.translate(insetLeftPx + lineDx, lineDy)
                    if (sl.lineCount > 1) {
                        val clipTop = if (i == 0) -10000f else sl.getLineTop(i).toFloat()
                        val clipBottom = if (i == sl.lineCount - 1) 10000f else sl.getLineBottom(i).toFloat()
                        canvas.clipRect(-10000f, clipTop, 10000f, clipBottom)
                    }
                    val wantUl = (lastTextDecoration and 1) != 0
                    val wantSt = (lastTextDecoration and 2) != 0
                    paint.isUnderlineText = wantUl
                    paint.isStrikeThruText = wantSt
                    try {
                        sl.draw(canvas)
                    } finally {
                        paint.isUnderlineText = false
                        paint.isStrikeThruText = false
                    }
                    canvas.restoreToCount(lineSave)
                }
            }
            canvas.restoreToCount(save)
        }
        if (!hasEffects) box.drawBorder(canvas, w, h)
    }
}

/**
 * Sparkline chart view (1.5dp rounded stroke + 3dp end dot).
 */
class BakeChart(context: Context) : View(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    private val path = Path()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG)
    private val density = context.resources.displayMetrics.density
    private var hasPoints = false
    private var endX = 0f
    private var endY = 0f

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        val moved = frameL != l || frameT != t
        frameL = l; frameT = t; frameR = r; frameB = b
        layout(l, t, r, b)
        if (moved) (parent as? View)?.invalidate()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    fun applyChart(points: FloatArray, colorArgb: Int) {
        stroke.color = colorArgb
        dot.color = colorArgb
        path.rewind()
        hasPoints = points.size >= 2 && (points.size % 2 == 0)
        if (hasPoints) {
            path.moveTo(points[0], points[1])
            var i = 2
            while (i < points.size) {
                path.lineTo(points[i], points[i + 1])
                i += 2
            }
            endX = points[points.size - 2]
            endY = points[points.size - 1]
        }
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        if (!hasPoints || width <= 0 || height <= 0) return
        val drawing = canvas.save()
        canvas.scale(density, density)
        val clipped = canvas.save()
        canvas.clipRect(0f, 0f, width.toFloat() / density, height.toFloat() / density)
        canvas.drawPath(path, stroke)
        canvas.restoreToCount(clipped)
        canvas.drawCircle(endX, endY, 3f, dot)
        canvas.restoreToCount(drawing)
    }
}

class BakeSvgView(context: Context) : View(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)
    private companion object {
        private val svgCache = object : LruCache<String, Bitmap>(128) {}
        private const val COLOR_NONE = 0L
        private const val COLOR_UNSUPPORTED = -1L

        private fun extractXmlAttr(attrs: String, name: String): String? {
            val nLen = name.length
            val len = attrs.length
            var i = 0
            while (i + nLen < len) {
                val idx = attrs.indexOf(name, i, ignoreCase = true)
                if (idx < 0) return null
                val beforeOk = idx == 0 || attrs[idx - 1].isWhitespace()
                var p = idx + nLen
                if (beforeOk) {
                    while (p < len && attrs[p].isWhitespace()) p++
                    if (p < len && attrs[p] == '=') {
                        p++
                        while (p < len && attrs[p].isWhitespace()) p++
                        if (p < len && (attrs[p] == '"' || attrs[p] == '\'')) {
                            val quote = attrs[p]
                            val valStart = p + 1
                            val valEnd = attrs.indexOf(quote, valStart)
                            if (valEnd >= valStart) {
                                return attrs.substring(valStart, valEnd)
                            }
                            return null
                        }
                    }
                }
                i = idx + nLen
            }
            return null
        }

        private fun parseHexDigit(ch: Char): Int = when (ch) {
            in '0'..'9' -> ch - '0'
            in 'a'..'f' -> ch - 'a' + 10
            in 'A'..'F' -> ch - 'A' + 10
            else -> -1
        }

        private fun parseSvgNumber(raw: String?): Float? {
            if (raw.isNullOrBlank()) return null
            var s = raw.trim()
            if (s.endsWith("px", ignoreCase = true)) {
                s = s.substring(0, s.length - 2).trim()
            }
            return s.toFloatOrNull()?.takeIf { it.isFinite() }
        }

        private fun applyOpacity(colorArgb: Long, opacity: Float): Int {
            val c = colorArgb.toInt()
            if (opacity >= 0.999f) return c
            val baseA = (c ushr 24) and 0xFF
            val outA = (baseA * opacity.coerceIn(0f, 1f)).roundToInt().coerceIn(0, 255)
            return (outA shl 24) or (c and 0x00FFFFFF)
        }
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var bitmap: Bitmap? = null
    private val dstRect = Rect()
    private val bmpPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private var currentColorArgb: Int = 0
    private var hasCurrentColor: Boolean = false
    private var hasVectorFastPath: Boolean = false
    private var hasVectorFill: Boolean = false
    private var hasVectorStroke: Boolean = false
    private var vectorVbX: Float = 0f
    private var vectorVbY: Float = 0f
    private var vectorVbW: Float = 0f
    private var vectorVbH: Float = 0f
    private val vectorPath = Path()
    private val vectorStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.BUTT
        strokeJoin = Paint.Join.MITER
    }
    private val vectorFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    var svgXml: String = ""
        private set

    private var viewportWidth = 0f
    private var viewportHeight = 0f

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        applySvgFrame(l, t, r, b, (r - l).toFloat(), (b - t).toFloat())
    }

    internal fun applySvgFrame(l: Int, t: Int, r: Int, b: Int, w: Float, h: Float) {
        // The bitmap is whole pixels, but viewBox scaling uses the unrounded viewport.
        val sizeChanged = viewportWidth != w || viewportHeight != h || frameR - frameL != r - l || frameB - frameT != b - t
        if (!sizeChanged && frameL == l && frameT == t && width == r - l && height == b - t) return
        viewportWidth = w
        viewportHeight = h
        frameL = l; frameT = t; frameR = r; frameB = b
        layout(l, t, r, b)
        if (sizeChanged && svgXml.isNotEmpty()) {
            if (!hasVectorFastPath) rasterizeIfNeeded()
            invalidate()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    fun applySvg(xml: String) {
        applySvgWithColor(xml, currentColorArgb, hasCurrentColor)
    }

    internal fun applySvgWithColor(xml: String, colorArgb: Int, hasColor: Boolean = true) {
        val effectiveHasColor = hasColor && colorArgb != 0
        if (svgXml != xml || currentColorArgb != colorArgb || hasCurrentColor != effectiveHasColor) {
            svgXml = xml
            currentColorArgb = colorArgb
            hasCurrentColor = effectiveHasColor
            if (!tryBuildVectorPolyline(xml)) {
                hasVectorFastPath = false
                rasterizeIfNeeded()
            }
            invalidate()
        }
    }

    private fun parseVectorColor(raw: String): Long {
        val s = raw.trim()
        if (s.isEmpty() || s.equals("none", ignoreCase = true) || s.equals("transparent", ignoreCase = true)) {
            return COLOR_NONE
        }
        if (s.equals("currentColor", ignoreCase = true)) {
            val c = if (hasCurrentColor) currentColorArgb else Color.BLACK
            return c.toLong() and 0xFFFFFFFFL
        }
        if (s[0] == '#') {
            if (s.length == 7) {
                var rgb = 0
                for (i in 1..6) {
                    val d = parseHexDigit(s[i])
                    if (d < 0) return COLOR_UNSUPPORTED
                    rgb = (rgb shl 4) or d
                }
                return 0xFF000000L or rgb.toLong()
            }
            if (s.length == 4) {
                val r = parseHexDigit(s[1])
                val g = parseHexDigit(s[2])
                val b = parseHexDigit(s[3])
                if (r < 0 || g < 0 || b < 0) return COLOR_UNSUPPORTED
                val rgb = (((r shl 4) or r) shl 16) or (((g shl 4) or g) shl 8) or ((b shl 4) or b)
                return 0xFF000000L or rgb.toLong()
            }
            return COLOR_UNSUPPORTED
        }
        var allAlpha = true
        for (i in 0 until s.length) {
            val ch = s[i]
            if (ch !in 'a'..'z' && ch !in 'A'..'Z') {
                allAlpha = false
                break
            }
        }
        if (allAlpha) {
            return try {
                Color.parseColor(s).toLong() and 0xFFFFFFFFL
            } catch (_: Throwable) {
                COLOR_UNSUPPORTED
            }
        }
        return COLOR_UNSUPPORTED
    }

    private fun tryBuildVectorPolyline(xml: String): Boolean {
        val s = xml.trim()
        if (s.length < 20) return false
        if (!s.startsWith("<svg", ignoreCase = true)) return false
        if (s.length > 4 && !s[4].isWhitespace() && s[4] != '>') return false
        if (!s.endsWith("</svg>", ignoreCase = true)) return false
        val svgOpenEnd = s.indexOf('>')
        if (svgOpenEnd < 4 || s[svgOpenEnd - 1] == '/') return false
        val svgAttrs = s.substring(4, svgOpenEnd)
        val inner = s.substring(svgOpenEnd + 1, s.length - 6).trim()
        if (inner.isEmpty()) return false

        val isPolyline = inner.startsWith("<polyline", ignoreCase = true) &&
            inner.length > 9 && inner[9].isWhitespace()
        val isPolygon = !isPolyline && inner.startsWith("<polygon", ignoreCase = true) &&
            inner.length > 8 && inner[8].isWhitespace()
        if (!isPolyline && !isPolygon) return false

        val tagLen = if (isPolyline) 9 else 8
        val shapeOpenEnd = inner.indexOf('>')
        if (shapeOpenEnd <= tagLen) return false
        val selfClosing = inner[shapeOpenEnd - 1] == '/'
        if (selfClosing) {
            if (shapeOpenEnd != inner.length - 1) return false
        } else {
            val tail = inner.substring(shapeOpenEnd + 1).trim()
            val expectedClose = if (isPolyline) "</polyline>" else "</polygon>"
            if (!tail.equals(expectedClose, ignoreCase = true)) return false
        }

        val attrEnd = if (selfClosing) shapeOpenEnd - 1 else shapeOpenEnd
        val shapeAttrs = inner.substring(tagLen, attrEnd)
        if (shapeAttrs.indexOf('<') >= 0) return false
        if (svgAttrs.contains("transform", ignoreCase = true) ||
            svgAttrs.contains("style", ignoreCase = true) ||
            svgAttrs.contains("url(", ignoreCase = true) ||
            shapeAttrs.contains("transform", ignoreCase = true) ||
            shapeAttrs.contains("style", ignoreCase = true) ||
            shapeAttrs.contains("stroke-dasharray", ignoreCase = true) ||
            shapeAttrs.contains("clip-path", ignoreCase = true) ||
            shapeAttrs.contains("filter", ignoreCase = true) ||
            shapeAttrs.contains("mask", ignoreCase = true) ||
            shapeAttrs.contains("url(", ignoreCase = true)
        ) {
            return false
        }

        // Parse viewBox (or fallback to width/height on <svg>)
        var vbX = 0f
        var vbY = 0f
        var vbW = 0f
        var vbH = 0f
        val vbStr = extractXmlAttr(svgAttrs, "viewBox")
        if (vbStr != null) {
            val vbVals = FloatArray(4)
            var count = 0
            var idx = 0
            val vLen = vbStr.length
            while (idx < vLen && count < 4) {
                while (idx < vLen && (vbStr[idx].isWhitespace() || vbStr[idx] == ',')) idx++
                if (idx >= vLen) break
                val start = idx
                while (idx < vLen && !vbStr[idx].isWhitespace() && vbStr[idx] != ',') idx++
                val v = vbStr.substring(start, idx).toFloatOrNull() ?: return false
                if (!v.isFinite()) return false
                vbVals[count++] = v
            }
            if (count != 4) return false
            vbX = vbVals[0]; vbY = vbVals[1]; vbW = vbVals[2]; vbH = vbVals[3]
        } else {
            vbW = parseSvgNumber(extractXmlAttr(svgAttrs, "width")) ?: return false
            vbH = parseSvgNumber(extractXmlAttr(svgAttrs, "height")) ?: return false
        }
        if (vbW <= 0f || vbH <= 0f) return false

        val ptsStr = extractXmlAttr(shapeAttrs, "points") ?: return false
        val fillStr = extractXmlAttr(shapeAttrs, "fill") ?: extractXmlAttr(svgAttrs, "fill")
        val strokeStr = extractXmlAttr(shapeAttrs, "stroke") ?: extractXmlAttr(svgAttrs, "stroke")
        val fillColor = if (fillStr == null) 0xFF000000L else parseVectorColor(fillStr)
        if (fillColor == COLOR_UNSUPPORTED) return false
        val strokeColor = if (strokeStr == null) COLOR_NONE else parseVectorColor(strokeStr)
        if (strokeColor == COLOR_UNSUPPORTED) return false

        val baseOpacity = parseSvgNumber(extractXmlAttr(shapeAttrs, "opacity")) ?: 1f
        val fillOpacity = (parseSvgNumber(extractXmlAttr(shapeAttrs, "fill-opacity")) ?: 1f) * baseOpacity
        val strokeOpacity = (parseSvgNumber(extractXmlAttr(shapeAttrs, "stroke-opacity")) ?: 1f) * baseOpacity
        val strokeWidth = parseSvgNumber(
            extractXmlAttr(shapeAttrs, "stroke-width") ?: extractXmlAttr(svgAttrs, "stroke-width")
        ) ?: 1f
        if (strokeWidth < 0f) return false

        val cap = when (extractXmlAttr(shapeAttrs, "stroke-linecap")?.trim()?.lowercase(Locale.US)) {
            null, "", "butt" -> Paint.Cap.BUTT
            "round" -> Paint.Cap.ROUND
            "square" -> Paint.Cap.SQUARE
            else -> return false
        }
        val join = when (extractXmlAttr(shapeAttrs, "stroke-linejoin")?.trim()?.lowercase(Locale.US)) {
            null, "", "miter" -> Paint.Join.MITER
            "round" -> Paint.Join.ROUND
            "bevel" -> Paint.Join.BEVEL
            else -> return false
        }

        // Parse points directly into reusable vectorPath without regex allocations
        vectorPath.reset()
        var i = 0
        val pLen = ptsStr.length
        var pairCount = 0
        var hasPendingX = false
        var pendingX = 0f
        while (i < pLen) {
            while (i < pLen && (ptsStr[i].isWhitespace() || ptsStr[i] == ',')) i++
            if (i >= pLen) break
            val start = i
            while (i < pLen && !ptsStr[i].isWhitespace() && ptsStr[i] != ',') i++
            val num = ptsStr.substring(start, i).toFloatOrNull() ?: return false
            if (!num.isFinite()) return false
            if (!hasPendingX) {
                pendingX = num
                hasPendingX = true
            } else {
                if (pairCount == 0) {
                    vectorPath.moveTo(pendingX, num)
                } else {
                    vectorPath.lineTo(pendingX, num)
                }
                pairCount++
                hasPendingX = false
            }
        }
        if (hasPendingX || pairCount < 2) return false
        if (isPolygon) vectorPath.close()

        vectorVbX = vbX
        vectorVbY = vbY
        vectorVbW = vbW
        vectorVbH = vbH
        hasVectorFill = fillColor != COLOR_NONE && fillOpacity > 0f
        if (hasVectorFill) {
            vectorFillPaint.color = applyOpacity(fillColor, fillOpacity)
        }
        hasVectorStroke = strokeColor != COLOR_NONE && strokeWidth > 0f && strokeOpacity > 0f
        if (hasVectorStroke) {
            vectorStrokePaint.color = applyOpacity(strokeColor, strokeOpacity)
            vectorStrokePaint.strokeWidth = strokeWidth
            vectorStrokePaint.strokeCap = cap
            vectorStrokePaint.strokeJoin = join
        }
        hasVectorFastPath = true
        bitmap = null
        return true
    }

    private fun rasterizeIfNeeded() {
        val w = frameR - frameL
        val h = frameB - frameT
        if (svgXml.isEmpty() || w <= 0 || h <= 0) {
            bitmap = null
            return
        }
        val dpr = resources.displayMetrics.density.coerceAtLeast(1f)
        val colorKey = if (hasCurrentColor) currentColorArgb else 0
        val key = "${w}x${h}:$viewportWidth:$viewportHeight:$dpr:$colorKey:$svgXml"
        val cached = svgCache.get(key)
        if (cached != null) {
            bitmap = cached
            return
        }
        val bytes = try {
            BakeNativeRootView.rasterizeSvgViewport(
                svgXml, w, h, viewportWidth / dpr, viewportHeight / dpr, dpr, colorKey,
            )
        } catch (_: Throwable) {
            null
        } ?: return
        if (bytes.size < w * h * 4) return
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bmp.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
        svgCache.put(key, bmp)
        bitmap = bmp
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        if (hasVectorFastPath) {
            if (width <= 0 || height <= 0 || vectorVbW <= 0f || vectorVbH <= 0f) return
            val s = min(viewportWidth / vectorVbW, viewportHeight / vectorVbH)
            val tx = (viewportWidth - vectorVbW * s) * 0.5f - vectorVbX * s
            val ty = (viewportHeight - vectorVbH * s) * 0.5f - vectorVbY * s
            val save = canvas.save()
            canvas.translate(tx, ty)
            canvas.scale(s, s)
            if (hasVectorFill) canvas.drawPath(vectorPath, vectorFillPaint)
            if (hasVectorStroke) canvas.drawPath(vectorPath, vectorStrokePaint)
            canvas.restoreToCount(save)
            return
        }
        val bmp = bitmap ?: return
        dstRect.set(0, 0, width, height)
        canvas.drawBitmap(bmp, null, dstRect, bmpPaint)
    }
}

class BakeImageView(context: Context) : ImageView(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private val box = BakeBoxVisual()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }
    private val drawMatrix = Matrix()
    private var onLoadListener: (() -> Unit)? = null
    private var onErrorListener: ((String) -> Unit)? = null
    internal var onNaturalSize: ((wDp: Float, hDp: Float) -> Unit)? = null
    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null
    private var pendingSvgXml: String? = null
    private var lastSvgRasterW: Int = 0
    private var lastSvgRasterH: Int = 0
    private var activeAnimatedDrawable: Animatable? = null

    private fun stopAnimation() {
        activeAnimatedDrawable?.stop()
        activeAnimatedDrawable = null
    }

    private fun installAnimatedDrawable(drawable: Drawable) {
        stopAnimation()
        setImageDrawable(drawable)
        val anim = drawable as? Animatable
        activeAnimatedDrawable = anim
        if (isAttachedToWindow) {
            anim?.start()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        activeAnimatedDrawable?.start()
    }

    override fun onDetachedFromWindow() {
        activeAnimatedDrawable?.stop()
        super.onDetachedFromWindow()
    }

    private var objectFit: Int = 0
    private var posXPct: Float = 0.5f
    private var posXPx: Float = 0f
    private var posYPct: Float = 0.5f
    private var posYPx: Float = 0f
    private var insetTopPx: Float = 0f
    private var insetRightPx: Float = 0f
    private var insetBottomPx: Float = 0f
    private var insetLeftPx: Float = 0f
    private var natWDp: Float = 0f
    private var natHDp: Float = 0f
    private var loadState: Int = 0 // 0 = idle, 1 = loaded, 2 = error
    private var lastErrorMessage: String = ""
    private var notifiedSource: String? = null
    private var matrixManaged: Boolean = true

    var sourceUri: String = ""
        private set

    init {
        scaleType = ScaleType.MATRIX
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (matrixManaged && pendingSvgXml == null && w > 0 && h > 0) {
            updateImageMatrix()
        }
    }

    private fun updateScaleMode() {
        val zeroInsets = insetTopPx == 0f && insetRightPx == 0f && insetBottomPx == 0f && insetLeftPx == 0f
        val next = if (pendingSvgXml == null && zeroInsets) {
            when {
                objectFit == 0 && posXPct == 0.5f && posYPct == 0.5f && posXPx == 0f && posYPx == 0f -> ScaleType.CENTER_CROP
                objectFit == 2 -> ScaleType.FIT_XY
                else -> ScaleType.MATRIX
            }
        } else {
            ScaleType.MATRIX
        }
        matrixManaged = next == ScaleType.MATRIX
        if (scaleType != next) {
            scaleType = next
        }
    }

    private fun scheduleLoadNotification(expectedSrc: String) {
        if (expectedSrc.isEmpty()) return
        BakeImageLoader.mainHandler.post {
            if (sourceUri != expectedSrc || notifiedSource == expectedSrc) return@post
            if (loadState == 1) {
                val cb = onLoadListener ?: return@post
                notifiedSource = expectedSrc
                cb.invoke()
            } else if (loadState == 2) {
                val cb = onErrorListener ?: return@post
                notifiedSource = expectedSrc
                cb.invoke(lastErrorMessage)
            }
        }
    }

    fun setLoadHandlers(onLoad: (() -> Unit)?, onError: ((String) -> Unit)?) {
        onLoadListener = onLoad
        onErrorListener = onError
        if ((onLoad != null || onError != null) && loadState != 0 && sourceUri.isNotEmpty() && notifiedSource != sourceUri) {
            scheduleLoadNotification(sourceUri)
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val newW = max(0, r - l)
        val newH = max(0, b - t)
        val sizeChanged = (frameR - frameL) != newW || (frameB - frameT) != newH
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == newW && height == newH) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(newW, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(newH, MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
        val svg = pendingSvgXml
        if (sizeChanged && svg != null && newW > 0 && newH > 0) {
            rerasterizeSvgIfNeeded(svg)
        }
        updateImageMatrix()
    }

    private fun rerasterizeSvgIfNeeded(svg: String) {
        val (dw, dh) = computeDrawnSizePx(natWDp, natHDp)
        val rw = dw.roundToInt().coerceIn(1, 2048)
        val rh = dh.roundToInt().coerceIn(1, 2048)
        if (rw == lastSvgRasterW && rh == lastSvgRasterH) return
        val decoded = BakeImageLoader.rasterizeSvg(svg, rw, rh, resources.displayMetrics.density) ?: return
        lastSvgRasterW = rw
        lastSvgRasterH = rh
        natWDp = decoded.naturalWidthDp
        natHDp = decoded.naturalHeightDp
        setImageBitmap(decoded.bitmap)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        if (alpha != opacity) alpha = opacity
        if (elevation != elevationPx) elevation = elevationPx
        val tz = if (zIndex == 0 && BakeStickyHelper.hasActiveSticky(this)) {
            BakeStickyHelper.stickyMinZPx(this)
        } else {
            zIndex.toFloat()
        }
        if (translationZ != tz) translationZ = tz
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        box.drawBackground(canvas, w, h)
        val il = insetLeftPx.coerceIn(0f, w)
        val it = insetTopPx.coerceIn(0f, h)
        val ir = (w - insetRightPx).coerceIn(il, w)
        val ib = (h - insetBottomPx).coerceIn(it, h)
        if (ir > il && ib > it) {
            val save = canvas.save()
            val insetMax = max(max(insetLeftPx, insetTopPx), max(insetRightPx, insetBottomPx))
            box.clipToBounds(canvas, il, it, ir, ib, insetMax)
            super.onDraw(canvas)
            canvas.restoreToCount(save)
        }
        box.drawBorder(canvas, w, h)
    }

    private fun liveWidthPx(): Float = if (width > 0) width.toFloat() else max(0f, (frameR - frameL).toFloat())
    private fun liveHeightPx(): Float = if (height > 0) height.toFloat() else max(0f, (frameB - frameT).toFloat())

    private fun computeDrawnSizePx(refNatW: Float, refNatH: Float): Pair<Float, Float> {
        val w = liveWidthPx()
        val h = liveHeightPx()
        val cw = (w - insetLeftPx - insetRightPx).coerceAtLeast(1f)
        val ch = (h - insetTopPx - insetBottomPx).coerceAtLeast(1f)
        val density = resources.displayMetrics.density
        val natPxW = max(1f, refNatW * density)
        val natPxH = max(1f, refNatH * density)
        return when (objectFit) {
            1 -> { // contain
                val s = min(cw / natPxW, ch / natPxH)
                (natPxW * s) to (natPxH * s)
            }
            2 -> cw to ch // fill
            3 -> natPxW to natPxH // none
            4 -> { // scale-down
                val s = min(1f, min(cw / natPxW, ch / natPxH))
                (natPxW * s) to (natPxH * s)
            }
            else -> { // cover (0)
                val s = max(cw / natPxW, ch / natPxH)
                (natPxW * s) to (natPxH * s)
            }
        }
    }

    private fun updateImageMatrix() {
        updateScaleMode()
        if (!matrixManaged) return
        val d = drawable ?: return
        val bmpW = d.intrinsicWidth.toFloat()
        val bmpH = d.intrinsicHeight.toFloat()
        if (bmpW <= 0f || bmpH <= 0f) return
        val w = liveWidthPx()
        val h = liveHeightPx()
        val cw = (w - insetLeftPx - insetRightPx).coerceAtLeast(0f)
        val ch = (h - insetTopPx - insetBottomPx).coerceAtLeast(0f)
        if (cw <= 0f || ch <= 0f) return
        val density = resources.displayMetrics.density
        val refW = if (natWDp > 0f) natWDp else bmpW
        val refH = if (natHDp > 0f) natHDp else bmpH
        val (drawW, drawH) = computeDrawnSizePx(refW, refH)
        val dx = insetLeftPx + (cw - drawW) * posXPct + posXPx * density
        val dy = insetTopPx + (ch - drawH) * posYPct + posYPx * density
        drawMatrix.setScale(drawW / bmpW, drawH / bmpH)
        drawMatrix.postTranslate(dx, dy)
        imageMatrix = drawMatrix
    }

    fun applySource(src: String, objectFit: Int) {
        applySource(src, objectFit, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f)
    }

    internal fun applySource(
        src: String,
        objectFit: Int,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
    ) {
        val changed = sourceUri != src
        sourceUri = src
        this.objectFit = objectFit and 0x7F
        this.posXPct = posXPct
        this.posXPx = posXPx
        this.posYPct = posYPct
        this.posYPx = posYPx
        this.insetTopPx = insetTopPx
        this.insetRightPx = insetRightPx
        this.insetBottomPx = insetBottomPx
        this.insetLeftPx = insetLeftPx
        if (!changed) {
            pendingSvgXml?.let { rerasterizeSvgIfNeeded(it) }
            updateImageMatrix()
            invalidate()
            return
        }
        pendingSvgXml = null
        lastSvgRasterW = 0
        lastSvgRasterH = 0
        loadState = 0
        lastErrorMessage = ""
        notifiedSource = null
        if (src.isEmpty()) {
            stopAnimation()
            natWDp = 0f
            natHDp = 0f
            setImageBitmap(null)
            return
        }
        val cacheKey = "${bundleAssetPrefix.orEmpty()}|${bundleDir?.absolutePath.orEmpty()}|$src"
        val cachedAnim = BakeImageLoader.animatedFramesCache.get(cacheKey)
        if (cachedAnim != null) {
            natWDp = cachedAnim.width.toFloat()
            natHDp = cachedAnim.height.toFloat()
            installAnimatedDrawable(cachedAnim.createDrawable())
            updateImageMatrix()
            onNaturalSize?.invoke(natWDp, natHDp)
            loadState = 1
            scheduleLoadNotification(src)
            return
        }
        val cachedAnimBytes = BakeImageLoader.animatedBytesCache.get(cacheKey)
        if (cachedAnimBytes != null) {
            val animDrawable = BakeAnimatedImageDecoder.decodeAnimatedGifOrWebp(cachedAnimBytes)
            if (animDrawable != null) {
                val nat = BakeImageLoader.naturalSizeCache[cacheKey]
                natWDp = nat?.first ?: animDrawable.intrinsicWidth.toFloat()
                natHDp = nat?.second ?: animDrawable.intrinsicHeight.toFloat()
                installAnimatedDrawable(animDrawable)
                updateImageMatrix()
                onNaturalSize?.invoke(natWDp, natHDp)
                loadState = 1
                scheduleLoadNotification(src)
                return
            }
        }
        val cached = BakeImageLoader.bitmapCache.get(cacheKey)
        if (cached != null) {
            stopAnimation()
            val nat = BakeImageLoader.naturalSizeCache[cacheKey]
            val cachedSvg = BakeImageLoader.svgXmlCache.get(cacheKey)
            pendingSvgXml = cachedSvg
            natWDp = nat?.first ?: cached.width.toFloat()
            natHDp = nat?.second ?: cached.height.toFloat()
            if (cachedSvg != null) {
                lastSvgRasterW = cached.width
                lastSvgRasterH = cached.height
                setImageBitmap(cached)
                if (frameR > frameL && frameB > frameT) {
                    rerasterizeSvgIfNeeded(cachedSvg)
                }
            } else {
                setImageBitmap(cached)
            }
            updateImageMatrix()
            onNaturalSize?.invoke(natWDp, natHDp)
            loadState = 1
            scheduleLoadNotification(src)
            return
        }

        val density = resources.displayMetrics.density
        val targetW = max(0, frameR - frameL)
        val targetH = max(0, frameB - frameT)

        if (src.startsWith("http://") || src.startsWith("https://")) {
            BakeImageLoader.pool.execute {
                try {
                    val conn = (URL(src).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 15_000
                        instanceFollowRedirects = true
                    }
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    val decoded = BakeImageLoader.decodeBytes(bytes, src, targetW, targetH, density)
                    if (decoded != null) {
                        if (decoded.animatedFrames != null) {
                            BakeImageLoader.animatedFramesCache.put(cacheKey, decoded.animatedFrames)
                        } else if (decoded.animatedBytes != null) {
                            BakeImageLoader.animatedBytesCache.put(cacheKey, decoded.animatedBytes)
                        } else if (decoded.bitmap != null) {
                            BakeImageLoader.bitmapCache.put(cacheKey, decoded.bitmap)
                            decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(cacheKey, it) }
                        }
                        BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
                        BakeImageLoader.mainHandler.post {
                            if (sourceUri == src) {
                                pendingSvgXml = decoded.svgXml
                                natWDp = decoded.naturalWidthDp
                                natHDp = decoded.naturalHeightDp
                                if (decoded.animatedFrames != null) {
                                    installAnimatedDrawable(decoded.animatedFrames.createDrawable())
                                } else if (decoded.animatedDrawable != null) {
                                    installAnimatedDrawable(decoded.animatedDrawable)
                                } else if (decoded.svgXml != null && decoded.bitmap != null) {
                                    stopAnimation()
                                    lastSvgRasterW = decoded.bitmap.width
                                    lastSvgRasterH = decoded.bitmap.height
                                    setImageBitmap(decoded.bitmap)
                                    if (frameR > frameL && frameB > frameT) {
                                        rerasterizeSvgIfNeeded(decoded.svgXml)
                                    }
                                } else if (decoded.bitmap != null) {
                                    stopAnimation()
                                    setImageBitmap(decoded.bitmap)
                                }
                                updateImageMatrix()
                                onNaturalSize?.invoke(decoded.naturalWidthDp, decoded.naturalHeightDp)
                                loadState = 1
                                scheduleLoadNotification(src)
                            }
                        }
                    } else {
                        BakeImageLoader.mainHandler.post {
                            if (sourceUri == src) {
                                loadState = 2
                                lastErrorMessage = "decode failed: $src"
                                scheduleLoadNotification(src)
                            }
                        }
                    }
                } catch (t: Throwable) {
                    BakeImageLoader.mainHandler.post {
                        if (sourceUri == src) {
                            loadState = 2
                            lastErrorMessage = t.message ?: "network error"
                            scheduleLoadNotification(src)
                        }
                    }
                }
            }
            return
        }

        val decoded = BakeImageLoader.decodeLocal(context, src, bundleAssetPrefix, bundleDir, targetW, targetH, density)
        if (decoded != null) {
            if (decoded.animatedFrames != null) {
                BakeImageLoader.animatedFramesCache.put(cacheKey, decoded.animatedFrames)
            } else if (decoded.animatedBytes != null) {
                BakeImageLoader.animatedBytesCache.put(cacheKey, decoded.animatedBytes)
            } else if (decoded.bitmap != null) {
                BakeImageLoader.bitmapCache.put(cacheKey, decoded.bitmap)
                decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(cacheKey, it) }
            }
            BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
            pendingSvgXml = decoded.svgXml
            natWDp = decoded.naturalWidthDp
            natHDp = decoded.naturalHeightDp
            if (decoded.animatedFrames != null) {
                installAnimatedDrawable(decoded.animatedFrames.createDrawable())
            } else if (decoded.animatedDrawable != null) {
                installAnimatedDrawable(decoded.animatedDrawable)
            } else if (decoded.svgXml != null && decoded.bitmap != null) {
                stopAnimation()
                lastSvgRasterW = decoded.bitmap.width
                lastSvgRasterH = decoded.bitmap.height
                setImageBitmap(decoded.bitmap)
                if (frameR > frameL && frameB > frameT) {
                    rerasterizeSvgIfNeeded(decoded.svgXml)
                }
            } else if (decoded.bitmap != null) {
                stopAnimation()
                setImageBitmap(decoded.bitmap)
            }
            updateImageMatrix()
            onNaturalSize?.invoke(decoded.naturalWidthDp, decoded.naturalHeightDp)
            loadState = 1
            scheduleLoadNotification(src)
        } else {
            stopAnimation()
            natWDp = 0f
            natHDp = 0f
            setImageBitmap(null)
            loadState = 2
            lastErrorMessage = "missing image: $src"
            scheduleLoadNotification(src)
        }
    }
}

internal data class SoftTextEdit(
    val kind: Kind,
    val data: String = "",
    val keyEventCode: Int? = null,
) {
    enum class Kind { INSERT_TEXT, DELETE_BACKWARD, LINE_BREAK, SUBMIT, COMPOSITION }

    val key: String
        get() = when {
            kind == Kind.COMPOSITION -> "Process"
            kind == Kind.LINE_BREAK || kind == Kind.SUBMIT -> "Enter"
            kind == Kind.DELETE_BACKWARD && keyEventCode != null -> "Backspace"
            else -> "Unidentified"
        }

    val code: String
        get() = if (key == "Enter" || key == "Backspace") key else ""

    val keyCode: Int
        get() = when (key) {
            "Enter" -> 13
            "Backspace" -> 8
            else -> 229
        }
}

internal data class DomKeyInfo(val key: String, val code: String, val keyCode: Int)

internal fun domKeyForEdit(edit: SoftTextEdit): DomKeyInfo {
    val kc = edit.keyEventCode
    if (kc != null && edit.kind == SoftTextEdit.Kind.INSERT_TEXT && edit.data.isNotEmpty()) {
        return when (kc) {
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> {
                val d = kc - KeyEvent.KEYCODE_0
                DomKeyInfo(edit.data, "Digit$d", '0'.code + d)
            }
            in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> {
                val d = kc - KeyEvent.KEYCODE_NUMPAD_0
                DomKeyInfo(edit.data, "Digit$d", '0'.code + d)
            }
            in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z -> {
                val ch = ('A'.code + (kc - KeyEvent.KEYCODE_A)).toChar()
                DomKeyInfo(edit.data, "Key$ch", ch.code)
            }
            KeyEvent.KEYCODE_SPACE -> DomKeyInfo(" ", "Space", 32)
            else -> {
                val cp = edit.data.codePointAt(0)
                val legacy = if (cp in 'a'.code..'z'.code) cp - 32 else cp
                DomKeyInfo(edit.data, "", legacy)
            }
        }
    }
    return DomKeyInfo(edit.key, edit.code, edit.keyCode)
}

internal fun composingText(text: CharSequence?): String? {
    val t = text as? Spannable ?: return null
    val a = BaseInputConnection.getComposingSpanStart(t)
    val b = BaseInputConnection.getComposingSpanEnd(t)
    return if (a >= 0 && b > a) t.subSequence(a, b).toString() else null
}

internal fun isComposing(text: CharSequence?): Boolean = composingText(text) != null

internal object BakeTextInputTraitsHelper {
    fun correctionFlags(autoCorrect: Boolean?, spellCheck: Boolean?): Int = when {
        spellCheck == false -> InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        autoCorrect == false && spellCheck != true -> InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        autoCorrect == true -> InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
        else -> 0
    }

    fun autofillHint(token: String?): String? = when (token) {
        "email" -> View.AUTOFILL_HINT_EMAIL_ADDRESS
        "username" -> View.AUTOFILL_HINT_USERNAME
        "current-password", "new-password" -> View.AUTOFILL_HINT_PASSWORD
        "one-time-code" -> "smsOTPCode"
        "name" -> View.AUTOFILL_HINT_NAME
        "tel", "tel-national" -> View.AUTOFILL_HINT_PHONE
        "street-address", "address-line1" -> View.AUTOFILL_HINT_POSTAL_ADDRESS
        "postal-code" -> View.AUTOFILL_HINT_POSTAL_CODE
        "cc-number" -> View.AUTOFILL_HINT_CREDIT_CARD_NUMBER
        "cc-csc" -> View.AUTOFILL_HINT_CREDIT_CARD_SECURITY_CODE
        "cc-exp" -> View.AUTOFILL_HINT_CREDIT_CARD_EXPIRATION_DATE
        "cc-exp-month" -> View.AUTOFILL_HINT_CREDIT_CARD_EXPIRATION_MONTH
        "cc-exp-year" -> View.AUTOFILL_HINT_CREDIT_CARD_EXPIRATION_YEAR
        "cc-name" -> "personName"
        "given-name" -> "personGivenName"
        "family-name" -> "personFamilyName"
        "additional-name" -> "personMiddleName"
        "nickname" -> "personName"
        "address-level2" -> "addressLocality"
        "address-level1" -> "addressRegion"
        "country", "country-name" -> "addressCountry"
        "bday" -> "birthDateFull"
        "sex" -> "gender"
        else -> null
    }
}

open class BakeTextInput(context: Context, multiline: Boolean = false) : EditText(context), BakeFramedView {
    /** The CSS box with `background-clip: padding-box` or unequal border sides (the shared painter). */
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`): drawn as a ring. */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        boxBackground.applyBorderWidths(top, right, bottom, left)
        if (boxBackground.box.hasDrawableContent) background = boxBackground
    }

    internal fun applyTextStyle(
        argb: Int,
        fontSizePx: Float,
        weight: Int,
        italic: Boolean,
        textAlign: Int,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
    ) {
        setTextColor(argb)
        isCursorVisible = !isReadOnly && Color.alpha(argb) != 0
        if (fontSizePx > 0f) setTextSize(TypedValue.COMPLEX_UNIT_PX, fontSizePx)
        typeface = BakeTypefaceCache.get(weight, italic)
        val hGrav = when (textAlign) {
            1 -> Gravity.CENTER_HORIZONTAL
            2 -> Gravity.END
            else -> Gravity.START
        }
        gravity = (if (isMultiline) Gravity.TOP else Gravity.CENTER_VERTICAL) or hGrav
        includeFontPadding = false
        setPadding(
            insetLeftPx.roundToInt().coerceAtLeast(0),
            insetTopPx.roundToInt().coerceAtLeast(0),
            insetRightPx.roundToInt().coerceAtLeast(0),
            insetBottomPx.roundToInt().coerceAtLeast(0),
        )
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var suppressWatcher = false
    private var lastCommittedValue = ""
    private var isMultiline = multiline
    private var isSecure = false
    private var isReadOnly = false
    private var currentInputMode = ""
    private var currentAutoCapitalize = "sentences"
    private var currentAutoCorrect: Boolean? = null
    private var currentSpellCheck: Boolean? = null
    private var currentAutoComplete: String? = null
    private var currentEnterKeyHint = ""
    private var savedKeyListener: KeyListener? = null

    private var currentEdit: SoftTextEdit? = null
    private var dispatchKeyDownEdit: SoftTextEdit? = null
    private var composingSent = false
    private var lastMarkedText = ""
    private var lastInputSig: Pair<String, String?>? = null
    private var submitPending = false

    private var softEditDispatcher: ((type: String, payload: Double, extra: Any?) -> Int)? = null
    private var onTextChangedListener: ((String) -> Unit)? = null
    private var onChangeListener: ((String) -> Unit)? = null
    private var onFocusListener: (() -> Unit)? = null
    private var onBlurListener: (() -> Unit)? = null
    private var onKeyDownListener: ((Map<String, Any?>) -> Unit)? = null
    private var onSubmitListener: ((String) -> Unit)? = null

    init {
        layoutParams = ViewGroup.LayoutParams(0, 0)
        background = null
        setPadding(16, 8, 16, 8)
        if (multiline) {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            isSingleLine = false
            imeOptions = EditorInfo.IME_ACTION_UNSPECIFIED
            gravity = Gravity.TOP or Gravity.START
        } else {
            inputType = InputType.TYPE_CLASS_TEXT
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
        }
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                if (suppressWatcher) return
                val value = s?.toString() ?: ""
                val marked = composingText(s)
                val sig = value to marked
                if (sig == lastInputSig) return
                val activeEdit = currentEdit
                val wasComposing = composingSent
                val prevMarked = lastMarkedText
                val onlyClearedSpan = activeEdit == null && wasComposing && marked == null && lastInputSig?.first == value
                lastInputSig = sig
                composingSent = marked != null
                if (marked != null) lastMarkedText = marked
                when {
                    onlyClearedSpan -> emitCompositionEnd(prevMarked)
                    activeEdit == null -> emitInputEvent(value, inputType = "", data = null, isComposing = marked != null)
                    else -> {
                        emitInputForEdit(value, activeEdit, isComposing = marked != null)
                        if (wasComposing && marked == null) {
                            emitCompositionEnd(activeEdit.data.ifEmpty { prevMarked })
                        }
                    }
                }
                if (marked == null) flushPendingSubmit()
            }
        })
        setOnFocusChangeListener { _, hasFocus ->
            if (hasFocus) {
                lastInputSig = (text?.toString() ?: "") to composingText(text)
                onFocusListener?.invoke()
            } else {
                if (composingSent) {
                    composingSent = false
                    emitCompositionEnd(lastMarkedText)
                }
                val cur = text?.toString() ?: ""
                if (cur != lastCommittedValue) {
                    lastCommittedValue = cur
                    onChangeListener?.invoke(cur)
                }
                onBlurListener?.invoke()
            }
        }
        setOnEditorActionListener { _, actionId, event ->
            if (isMultiline) return@setOnEditorActionListener false
            if (event != null && event.action != KeyEvent.ACTION_DOWN) return@setOnEditorActionListener true
            if (actionId == EditorInfo.IME_ACTION_NEXT || actionId == EditorInfo.IME_ACTION_PREVIOUS) {
                return@setOnEditorActionListener false
            }
            if (currentEdit != null) {
                performSubmitAction()
            } else {
                applyEdit(SoftTextEdit(SoftTextEdit.Kind.SUBMIT)) {
                    performSubmitAction()
                    true
                }
            }
            event != null || (currentEdit != null && actionId != EditorInfo.IME_ACTION_DONE)
        }
    }

    private fun performSubmitAction() {
        if (isComposing(text)) {
            submitPending = true
            postDelayed({ flushPendingSubmit() }, 300L)
        } else {
            submit()
        }
    }

    private fun flushPendingSubmit() {
        if (!submitPending) return
        submitPending = false
        submit()
    }

    /** Sends change (if the value moved) and submit, then ends editing as the iOS field's return
     *  key does (resignFirstResponder): a single-line field blurs and closes the keyboard whatever
     *  its enterKeyHint, unless the submit handler has already moved focus to another view. */
    private fun submit() {
        val cur = text?.toString() ?: ""
        if (cur != lastCommittedValue) {
            lastCommittedValue = cur
            onChangeListener?.invoke(cur)
        }
        onSubmitListener?.invoke(cur)
        if (!isMultiline && hasFocus()) endEditing(this)
    }

    private fun dispatchSoftEvent(type: String, payload: Double, extra: Any?): Int {
        return softEditDispatcher?.invoke(type, payload, extra) ?: 0
    }

    private fun emitKeyEvent(edit: SoftTextEdit, down: Boolean, composing: Boolean): Int {
        val dom = domKeyForEdit(edit)
        val extra = linkedMapOf<String, Any?>(
            "key" to dom.key,
            "code" to dom.code,
            "keyCode" to dom.keyCode.toDouble(),
            "isComposing" to composing,
            "value" to (text?.toString() ?: ""),
        )
        val dispatcher = softEditDispatcher
        if (dispatcher != null) {
            return dispatcher(if (down) "keydown" else "keyup", dom.keyCode.toDouble(), extra)
        }
        if (down) {
            onKeyDownListener?.invoke(extra)
        }
        return 0
    }

    private fun beforeInputMap(inputType: String, data: String?, isComposing: Boolean, cancelable: Boolean): Map<String, Any?> {
        return linkedMapOf<String, Any?>(
            "inputType" to inputType,
            "data" to data,
            "isComposing" to isComposing,
            "cancelable" to cancelable,
            "value" to (text?.toString() ?: ""),
        )
    }

    private fun emitCompositionEnd(data: String) {
        dispatchSoftEvent("compositionend", 0.0, linkedMapOf<String, Any?>("data" to data))
    }

    private fun emitInputForEdit(value: String, edit: SoftTextEdit, isComposing: Boolean) {
        val (inputType, dataVal) = when (edit.kind) {
            SoftTextEdit.Kind.INSERT_TEXT -> "insertText" to edit.data
            SoftTextEdit.Kind.DELETE_BACKWARD -> "deleteContentBackward" to null
            SoftTextEdit.Kind.LINE_BREAK -> "insertLineBreak" to null
            SoftTextEdit.Kind.COMPOSITION -> "insertCompositionText" to edit.data
            SoftTextEdit.Kind.SUBMIT -> "insertText" to edit.data
        }
        emitInputEvent(value, inputType, dataVal, isComposing || edit.kind == SoftTextEdit.Kind.COMPOSITION)
    }

    private fun emitInputEvent(value: String, inputType: String, data: String?, isComposing: Boolean) {
        val dispatcher = softEditDispatcher
        if (dispatcher != null) {
            val obj = linkedMapOf<String, Any?>(
                "value" to value,
                "inputType" to inputType,
                "data" to data,
                "isComposing" to isComposing,
            )
            dispatcher("input", 0.0, obj)
        } else {
            onTextChangedListener?.invoke(value)
        }
    }

    private fun allowEdit(edit: SoftTextEdit): Boolean {
        if (edit.kind == SoftTextEdit.Kind.COMPOSITION) {
            emitKeyEvent(edit, down = true, composing = true)
            if (!composingSent) {
                dispatchSoftEvent("compositionstart", 0.0, linkedMapOf<String, Any?>("data" to ""))
                composingSent = true
            }
            lastMarkedText = edit.data
            dispatchSoftEvent("compositionupdate", 0.0, linkedMapOf<String, Any?>("data" to edit.data))
            dispatchSoftEvent(
                "beforeinput",
                0.0,
                beforeInputMap("insertCompositionText", edit.data, isComposing = true, cancelable = false),
            )
            return true
        }
        val keyFlags = emitKeyEvent(edit, down = true, composing = false)
        if ((keyFlags and 2) != 0) return false
        if (edit.kind == SoftTextEdit.Kind.SUBMIT) return true
        val (inputType, dataVal) = when (edit.kind) {
            SoftTextEdit.Kind.INSERT_TEXT -> "insertText" to edit.data
            SoftTextEdit.Kind.DELETE_BACKWARD -> "deleteContentBackward" to null
            SoftTextEdit.Kind.LINE_BREAK -> "insertLineBreak" to null
            else -> return true
        }
        val biFlags = dispatchSoftEvent(
            "beforeinput",
            0.0,
            beforeInputMap(inputType, dataVal, isComposing = false, cancelable = true),
        )
        return (biFlags and 2) == 0
    }

    private inline fun applyEdit(
        requested: SoftTextEdit,
        sendUp: Boolean = true,
        apply: () -> Boolean,
    ): Boolean {
        if (currentEdit != null) return apply()
        val hasMarkedText = isComposing(text)
        val composing = requested.kind == SoftTextEdit.Kind.COMPOSITION || hasMarkedText
        val action = if (composing) SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, requested.data) else requested
        val hasCompositionText = composing && (hasMarkedText || requested.data.isNotEmpty()) &&
            (requested.kind == SoftTextEdit.Kind.COMPOSITION || requested.kind == SoftTextEdit.Kind.INSERT_TEXT)
        val notified = hasCompositionText && allowEdit(action)
        if (composing && !notified) emitKeyEvent(action, down = true, composing = true)
        if (!composing && !allowEdit(action)) {
            if (sendUp) emitKeyEvent(action, down = false, composing = false)
            return true
        }
        currentEdit = when {
            notified -> action
            requested.kind == SoftTextEdit.Kind.COMPOSITION -> requested.copy(kind = SoftTextEdit.Kind.INSERT_TEXT)
            else -> requested
        }
        try {
            return apply()
        } finally {
            currentEdit = null
            if (sendUp) emitKeyEvent(action, down = false, composing = composing)
        }
    }

    private fun notifyCompositionEnded() {
        if (composingSent && !isComposing(text)) {
            composingSent = false
            val value = text?.toString() ?: ""
            lastInputSig = value to null
            emitCompositionEnd(lastMarkedText)
        }
        if (!isComposing(text)) flushPendingSubmit()
    }

    private inline fun commitTextInternal(text: CharSequence?, apply: () -> Boolean): Boolean {
        val data = text?.toString().orEmpty()
        val kind = when {
            data != "\n" -> SoftTextEdit.Kind.INSERT_TEXT
            isMultiline -> SoftTextEdit.Kind.LINE_BREAK
            else -> SoftTextEdit.Kind.SUBMIT
        }
        return applyEdit(SoftTextEdit(kind, data)) {
            if (kind == SoftTextEdit.Kind.SUBMIT) onEditorAction(EditorInfo.IME_ACTION_UNSPECIFIED)
            val consumed = kind == SoftTextEdit.Kind.SUBMIT || apply()
            notifyCompositionEnded()
            consumed
        }
    }

    private fun keyEditForKeyEvent(event: KeyEvent): SoftTextEdit? {
        val kind = when (event.keyCode) {
            KeyEvent.KEYCODE_DEL -> SoftTextEdit.Kind.DELETE_BACKWARD
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER ->
                if (isMultiline) SoftTextEdit.Kind.LINE_BREAK else SoftTextEdit.Kind.SUBMIT
            else -> {
                val unicode = event.unicodeChar
                if (unicode <= 0 || Character.isISOControl(unicode) ||
                    event.isCtrlPressed || event.isMetaPressed || event.isAltPressed
                ) return null
                return SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, String(Character.toChars(unicode)), event.keyCode)
            }
        }
        return SoftTextEdit(kind, keyEventCode = event.keyCode)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (currentEdit != null) return super.dispatchKeyEvent(event)
        when (event.action) {
            KeyEvent.ACTION_DOWN -> {
                val requested = keyEditForKeyEvent(event) ?: return super.dispatchKeyEvent(event)
                val composing = isComposing(text)
                dispatchKeyDownEdit = if (composing) requested.copy(kind = SoftTextEdit.Kind.COMPOSITION) else requested
                applyEdit(requested, sendUp = false) {
                    if (requested.kind == SoftTextEdit.Kind.SUBMIT) {
                        performSubmitAction()
                        true
                    } else {
                        super.dispatchKeyEvent(event)
                    }
                }
                return true
            }
            KeyEvent.ACTION_UP -> {
                val action = dispatchKeyDownEdit?.takeIf { it.keyEventCode == event.keyCode }
                    ?: return super.dispatchKeyEvent(event)
                dispatchKeyDownEdit = null
                emitKeyEvent(action, down = false, composing = action.kind == SoftTextEdit.Kind.COMPOSITION)
                return true
            }
            else -> return super.dispatchKeyEvent(event)
        }
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val ic = super.onCreateInputConnection(outAttrs) ?: return null
        if (isMultiline && (imeOptions and EditorInfo.IME_MASK_ACTION) != EditorInfo.IME_ACTION_UNSPECIFIED) {
            outAttrs.imeOptions = outAttrs.imeOptions and EditorInfo.IME_FLAG_NO_ENTER_ACTION.inv()
        }
        return object : InputConnectionWrapper(ic, false) {
            private var keyDown: SoftTextEdit? = null

            override fun finishComposingText(): Boolean =
                super.finishComposingText().also { notifyCompositionEnded() }

            override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean =
                commitTextInternal(text) { super.commitText(text, newCursorPosition) }

            override fun commitText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
                commitTextInternal(text) { super.commitText(text, newCursorPosition, attr) }

            override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean =
                applyEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text?.toString().orEmpty())) {
                    super.setComposingText(text, newCursorPosition)
                }

            override fun setComposingText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
                applyEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text.toString())) {
                    super.setComposingText(text, newCursorPosition, attr)
                }

            override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
                if (beforeLength > 0 && afterLength == 0) {
                    applyEdit(SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)) {
                        super.deleteSurroundingText(beforeLength, afterLength)
                    }
                } else {
                    super.deleteSurroundingText(beforeLength, afterLength)
                }

            override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean =
                if (beforeLength > 0 && afterLength == 0) {
                    applyEdit(SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)) {
                        super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
                    }
                } else {
                    super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
                }

            override fun sendKeyEvent(event: KeyEvent): Boolean {
                when (event.action) {
                    KeyEvent.ACTION_DOWN -> {
                        val requested = keyEditForKeyEvent(event) ?: return super.sendKeyEvent(event)
                        val composing = isComposing(text)
                        keyDown = if (composing) requested.copy(kind = SoftTextEdit.Kind.COMPOSITION) else requested
                        applyEdit(requested, sendUp = false) {
                            if (requested.kind == SoftTextEdit.Kind.SUBMIT) {
                                performSubmitAction()
                                true
                            } else {
                                onKeyDown(event.keyCode, event)
                            }
                        }
                    }
                    KeyEvent.ACTION_UP -> {
                        val action = keyDown?.takeIf { it.keyEventCode == event.keyCode }
                            ?: keyEditForKeyEvent(event)
                            ?: return super.sendKeyEvent(event)
                        keyDown = null
                        emitKeyEvent(action, down = false, composing = action.kind == SoftTextEdit.Kind.COMPOSITION)
                    }
                    else -> return super.sendKeyEvent(event)
                }
                return true
            }

            override fun performEditorAction(actionCode: Int): Boolean {
                if (actionCode == EditorInfo.IME_ACTION_NEXT || actionCode == EditorInfo.IME_ACTION_PREVIOUS) {
                    return super.performEditorAction(actionCode)
                }
                return if (isMultiline) {
                    commitTextInternal("\n") { super.commitText("\n", 1) }
                } else {
                    applyEdit(SoftTextEdit(SoftTextEdit.Kind.SUBMIT)) { super.performEditorAction(actionCode) }
                }
            }

            override fun setSelection(start: Int, end: Int): Boolean =
                super.setSelection(start, end).also { notifyCompositionEnded() }

            override fun endBatchEdit(): Boolean =
                super.endBatchEdit().also { notifyCompositionEnded() }
        }
    }

    internal fun setSoftEditDispatcher(dispatcher: ((type: String, payload: Double, extra: Any?) -> Int)?) {
        softEditDispatcher = dispatcher
    }

    internal fun setKeyDownHandler(listener: ((Map<String, Any?>) -> Unit)?) {
        onKeyDownListener = listener
    }

    fun setInputHandler(listener: ((String) -> Unit)?) {
        onTextChangedListener = listener
    }

    fun setChangeHandler(listener: ((String) -> Unit)?) {
        onChangeListener = listener
    }

    fun setFocusHandlers(onFocus: (() -> Unit)?, onBlur: (() -> Unit)?) {
        onFocusListener = onFocus
        onBlurListener = onBlur
    }

    fun setSubmitHandler(listener: ((String) -> Unit)?) {
        onSubmitListener = listener
    }

    fun applyPlaceholder(placeholder: String) {
        if (hint?.toString() != placeholder) {
            hint = placeholder
        }
    }

    fun applySecureTextEntry(secure: Boolean) {
        if (isSecure == secure) return
        isSecure = secure
        applyEffectiveInputType()
        setSelection(text?.length ?: 0)
    }

    private fun parseOptionalBoolean(obj: JSONObject, key: String): Boolean? {
        if (!obj.has(key) || obj.isNull(key)) return null
        return when (val v = obj.opt(key)) {
            is Boolean -> v
            is String -> when (v.trim().lowercase(Locale.US)) {
                "true", "on", "yes", "1" -> true
                "false", "off", "no", "0" -> false
                else -> null
            }
            else -> null
        }
    }

    private fun applyEffectiveInputType() {
        var type = when (currentInputMode) {
            "email", "email-address" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            "url" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            "numeric", "number", "number-pad" -> InputType.TYPE_CLASS_NUMBER
            "decimal", "decimal-pad" ->
                InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            "tel", "phone-pad" -> InputType.TYPE_CLASS_PHONE
            else -> InputType.TYPE_CLASS_TEXT
        }
        if ((type and InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT) {
            type = type or when (currentAutoCapitalize) {
                "none", "off" -> 0
                "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
                "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
                else -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            }
            type = type or BakeTextInputTraitsHelper.correctionFlags(currentAutoCorrect, currentSpellCheck)
            if (isSecure) {
                type = (type and InputType.TYPE_MASK_VARIATION.inv()) or InputType.TYPE_TEXT_VARIATION_PASSWORD
            }
            if (isMultiline) {
                type = type or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            }
        } else if (isSecure && (type and InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_NUMBER) {
            type = type or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        suppressWatcher = true
        try {
            setRawInputType(type)
            showSoftInputOnFocus = currentInputMode != "none"
            transformationMethod = if (isSecure) PasswordTransformationMethod.getInstance() else null
            val ret = currentEnterKeyHint.ifEmpty {
                if (currentInputMode == "search") "search" else if (isMultiline) "enter" else "done"
            }
            imeOptions = when (ret) {
                "go" -> EditorInfo.IME_ACTION_GO
                "next" -> EditorInfo.IME_ACTION_NEXT
                "previous" -> EditorInfo.IME_ACTION_PREVIOUS
                "search" -> EditorInfo.IME_ACTION_SEARCH
                "send" -> EditorInfo.IME_ACTION_SEND
                "enter" -> EditorInfo.IME_ACTION_UNSPECIFIED
                else -> EditorInfo.IME_ACTION_DONE
            }
            val hint = BakeTextInputTraitsHelper.autofillHint(currentAutoComplete)
            if (hint != null) {
                setAutofillHints(hint)
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_YES
            } else {
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_AUTO
            }
        } finally {
            suppressWatcher = false
        }
    }

    fun applyPayload(json: String) {
        if (!json.startsWith("{")) return
        try {
            val obj = JSONObject(json)
            if (obj.has("placeholder")) applyPlaceholder(obj.optString("placeholder", ""))
            var traitsChanged = false
            val typeStr = obj.optString("type", "").lowercase(Locale.US)
            val nextSecure = if (obj.has("secureTextEntry")) {
                obj.optBoolean("secureTextEntry", false) || typeStr == "password"
            } else if (typeStr == "password") {
                true
            } else {
                isSecure
            }
            if (nextSecure != isSecure) {
                isSecure = nextSecure
                traitsChanged = true
            }
            val mode = when {
                obj.has("inputMode") -> obj.optString("inputMode", "").lowercase(Locale.US)
                obj.has("keyboardType") -> obj.optString("keyboardType", "").lowercase(Locale.US)
                typeStr.isNotEmpty() -> typeStr
                else -> currentInputMode
            }
            if (mode != currentInputMode) {
                currentInputMode = mode
                traitsChanged = true
            }
            if (obj.has("autoCapitalize")) {
                val nextCap = obj.optString("autoCapitalize", "sentences").lowercase(Locale.US)
                if (nextCap != currentAutoCapitalize) {
                    currentAutoCapitalize = nextCap
                    traitsChanged = true
                }
            }
            if (obj.has("autoCorrect")) {
                val nextAc = parseOptionalBoolean(obj, "autoCorrect")
                if (nextAc != currentAutoCorrect) {
                    currentAutoCorrect = nextAc
                    traitsChanged = true
                }
            }
            if (obj.has("spellCheck")) {
                val nextSc = parseOptionalBoolean(obj, "spellCheck")
                if (nextSc != currentSpellCheck) {
                    currentSpellCheck = nextSc
                    traitsChanged = true
                }
            }
            if (obj.has("autoComplete")) {
                val nextAu = obj.optString("autoComplete", "").trim().lowercase(Locale.US).ifEmpty { null }
                if (nextAu != currentAutoComplete) {
                    currentAutoComplete = nextAu
                    traitsChanged = true
                }
            }
            if (obj.has("enterKeyHint") || obj.has("returnKeyType")) {
                val nextRet = obj.optString("enterKeyHint", obj.optString("returnKeyType", "")).lowercase(Locale.US)
                if (nextRet != currentEnterKeyHint) {
                    currentEnterKeyHint = nextRet
                    traitsChanged = true
                }
            }
            if (traitsChanged) {
                applyEffectiveInputType()
            }
            if (obj.has("maxLength")) {
                val maxLen = obj.optInt("maxLength", -1)
                filters = if (maxLen > 0) arrayOf(InputFilter.LengthFilter(maxLen)) else emptyArray()
            }
            if (obj.has("readOnly")) {
                val ro = obj.optBoolean("readOnly", false)
                if (ro != isReadOnly) {
                    isReadOnly = ro
                    if (ro) {
                        if (keyListener != null) savedKeyListener = keyListener
                        keyListener = null
                        isCursorVisible = false
                    } else {
                        if (savedKeyListener != null) keyListener = savedKeyListener
                        isCursorVisible = Color.alpha(currentTextColor) != 0
                    }
                }
            }
            if (obj.has("disabled")) isEnabled = !obj.optBoolean("disabled", false)
            if (obj.has("value")) {
                applyControlValue(obj.optString("value", ""), !isEnabled)
            } else if (obj.has("defaultValue") && (text?.isEmpty() != false) && lastCommittedValue.isEmpty()) {
                applyControlValue(obj.optString("defaultValue", ""), !isEnabled)
            }
        } catch (_: Throwable) {
        }
    }

    fun applyControlValue(value: String, disabled: Boolean) {
        isEnabled = !disabled
        if (text?.toString() != value) {
            suppressWatcher = true
            try {
                // Mutate the Editable in place instead of calling setText(): EditText.setText()
                // invokes InputMethodManager.restartInput(), which tears down the active
                // InputConnection mid-keystroke when JS updates a controlled value inside
                // onKeyDown, causing the IME's following ACTION_UP key event to be dropped.
                val editable = text
                if (editable != null) {
                    BaseInputConnection.removeComposingSpans(editable)
                    editable.replace(0, editable.length, value)
                } else {
                    setText(value)
                }
                setSelection(value.length)
                lastCommittedValue = value
                lastInputSig = value to null
                composingSent = false
                lastMarkedText = ""
            } finally {
                suppressWatcher = false
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val w = max(0, r - l)
        val h = max(0, b - t)
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == w && height == h && layout != null) return
        frameL = l; frameT = t; frameR = r; frameB = b
        val lp = layoutParams
        if (lp == null) {
            layoutParams = ViewGroup.LayoutParams(w, h)
        } else if (lp.width != w || lp.height != h) {
            lp.width = w
            lp.height = h
        }
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        if (width <= 0 || height <= 0) return
        if (layout == null) {
            measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
        }
        if (layout == null) return
        super.onDraw(canvas)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        val borderAlpha = (borderArgb ushr 24) and 0xFF
        val hasStroke = borderWidthPx > 0f && borderAlpha != 0 && (borderStyle and 0x0F) != 3
        // `background-clip: padding-box` (bit 8); spread-only `box-shadow` ring (bit 9).
        val sides = (borderStyle ushr 4) and 0x0F
        val borderIsRing = (borderStyle and 0x200) != 0
        val paddingBox = !borderIsRing && (borderStyle and 0x100) != 0 && sides != 0 && borderWidthPx > 0f
        if (bgAlpha != 0 || hasStroke) {
            val radii = floatArrayOf(rTL, rTL, rTR, rTR, rBR, rBR, rBL, rBL)
            boxBackground.apply(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
            if (paddingBox || borderIsRing) {
                background = boxBackground
            } else {
                background = GradientDrawable().apply {
                    setColor(bgArgb)
                    cornerRadii = radii
                    if (hasStroke) setStroke(borderWidthPx.roundToInt().coerceAtLeast(1), borderArgb)
                }
            }
        } else {
            background = null
        }
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

class BakeTextArea(context: Context) : BakeTextInput(context, multiline = true)

class BakeSwitchView(context: Context) : Switch(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var suppressChange = false

    fun applySwitch(checked: Boolean, disabled: Boolean) {
        isEnabled = !disabled
        if (isChecked != checked) {
            suppressChange = true
            isChecked = checked
            suppressChange = false
        }
    }

    fun setToggleHandler(listener: ((Boolean) -> Unit)?) {
        if (listener == null) {
            setOnCheckedChangeListener(null)
        } else {
            setOnCheckedChangeListener { _, isNowChecked ->
                if (!suppressChange) listener(isNowChecked)
            }
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(max(0, r - l), MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(max(0, b - t), MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Polymorphic native Android control container for `VIEW_KIND_CONTROL`:
 * Switch (`Toggle`), CheckBox (`Checkbox`), SeekBar (`Slider`), Spinner (`Select`/`Picker`),
 * indeterminate ProgressBar (`ActivityIndicator`), and horizontal ProgressBar (`Progress`/`Meter`).
 */
class BakeControlView(context: Context) : FrameLayout(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)
    companion object {
        const val KIND_NONE = 0
        const val KIND_TOGGLE = 1
        const val KIND_CHECKBOX = 2
        const val KIND_SLIDER = 3
        const val KIND_SELECT = 4
        const val KIND_PROGRESS = 5
        const val KIND_SPINNER = 6
        const val KIND_METER = 7
        const val KIND_RADIO = 12

        /** Whether a control at CSS `opacity` is invisible (drawn through nothing, not alpha 0). */
        internal fun drawsNothingAt(opacity: Float): Boolean = opacity < 0.01f
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var activeKind = -1
    private var childControl: View? = null
    private var suppressEvents = false

    private var sliderMin = 0.0
    private var sliderMax = 100.0
    private var sliderStep = 0.0
    private var selectValues = ArrayList<String>()
    private var selectLabels = ArrayList<String>()
    private var pendingSelectValue: String? = null

    /**
     * A select whose box is the author's (`appearance: none` or author paint) shows the label the
     * core sends as text over the author's box; the platform spinner stays, invisible, for the
     * picker on tap. `null` for any other control.
     */
    internal var authorLabel: BakeText? = null
        private set

    /** The spinner's CSS `color` (RN ActivityIndicator `color`), kept for a spinner made after it arrives. */
    private var spinnerArgb = 0

    /** Tints the spinner in its CSS `color`, which the core sends as a text meta with no text. */
    internal fun applySpinnerColor(argb: Int) {
        spinnerArgb = argb
        val bar = childControl as? ProgressBar ?: return
        if (!bar.isIndeterminate) return
        bar.indeterminateTintList = if (argb ushr 24 == 0) null else ColorStateList.valueOf(argb)
    }

    private var onToggleListener: ((Boolean) -> Unit)? = null
    private var onSliderInputListener: ((Double) -> Unit)? = null
    private var onSliderChangeListener: ((Double) -> Unit)? = null
    private var onSelectChangeListener: ((Int, String) -> Unit)? = null

    fun setToggleHandler(listener: ((Boolean) -> Unit)?) {
        onToggleListener = listener
    }

    fun setSliderHandlers(onInput: ((Double) -> Unit)?, onChange: ((Double) -> Unit)?) {
        onSliderInputListener = onInput
        onSliderChangeListener = onChange
    }

    fun setSelectHandler(listener: ((Int, String) -> Unit)?) {
        onSelectChangeListener = listener
    }

    fun applyControl(
        controlKind: Int,
        value: String,
        checked: Boolean,
        disabled: Boolean,
        numericValue: Double,
    ) {
        val kind = if (controlKind == KIND_NONE && activeKind >= 0) activeKind else controlKind
        ensureChildForKind(kind)
        isEnabled = !disabled
        val c = childControl ?: return
        c.isEnabled = !disabled
        suppressEvents = true
        try {
            when (c) {
                is Switch -> if (c.isChecked != checked) c.isChecked = checked
                is CheckBox -> if (c.isChecked != checked) c.isChecked = checked
                is RadioButton -> if (c.isChecked != checked) c.isChecked = checked
                is SeekBar -> {
                    val v = numericValue.takeIf { it.isFinite() } ?: value.toDoubleOrNull() ?: 0.0
                    if (v > sliderMax) sliderMax = v
                    if (v < sliderMin) sliderMin = v
                    val span = (sliderMax - sliderMin).takeIf { it > 0.0 } ?: 1.0
                    val prog = (((v - sliderMin) / span) * 1000.0).roundToInt().coerceIn(0, 1000)
                    if (c.progress != prog) c.progress = prog
                }
                is Spinner -> {
                    pendingSelectValue = value
                    val idx = selectValues.indexOf(value)
                    if (idx >= 0 && c.selectedItemPosition != idx) {
                        c.setSelection(idx, false)
                    }
                }
                is ProgressBar -> {
                    if (!c.isIndeterminate) {
                        val v = numericValue.takeIf { it.isFinite() } ?: value.toDoubleOrNull() ?: 0.0
                        val frac = if (v > 1.0) (v / 100.0) else v
                        c.progress = (frac.coerceIn(0.0, 1.0) * 1000.0).roundToInt()
                    }
                }
            }
        } finally {
            suppressEvents = false
        }
        layoutChildNow()
    }

    fun applySelectPayload(payloadJson: String, authorAppearance: Boolean = false) {
        if (!payloadJson.startsWith("{")) return
        try {
            val obj = JSONObject(payloadJson)
            if (obj.has("options")) {
                ensureChildForKind(KIND_SELECT)
                setAuthorAppearance(authorAppearance)
                val arr = obj.optJSONArray("options") ?: JSONArray()
                selectValues.clear()
                selectLabels.clear()
                for (i in 0 until arr.length()) {
                    val item = arr.opt(i)
                    when (item) {
                        is JSONObject -> {
                            val v = item.optString("value", item.optString("label", ""))
                            val l = item.optString("label", v)
                            selectValues.add(v)
                            selectLabels.add(l)
                        }
                        else -> {
                            val s = item?.toString() ?: ""
                            selectValues.add(s)
                            selectLabels.add(s)
                        }
                    }
                }
                val spinner = childControl as? Spinner ?: return
                suppressEvents = true
                val adapter = object : ArrayAdapter<String>(
                    context,
                    android.R.layout.simple_spinner_item,
                    selectLabels,
                ) {
                    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                        val v = super.getView(position, convertView, parent)
                        if (v is TextView) {
                            v.isSingleLine = true
                            v.ellipsize = TextUtils.TruncateAt.END
                            v.gravity = Gravity.CENTER_VERTICAL
                            v.setPadding(v.paddingLeft, 0, v.paddingRight, 0)
                            v.includeFontPadding = false
                        }
                        return v
                    }
                }
                adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                spinner.adapter = adapter
                val targetVal = obj.optString("value", pendingSelectValue ?: "")
                val idx = selectValues.indexOf(targetVal).coerceAtLeast(0)
                if (idx < selectValues.size) spinner.setSelection(idx, false)
                suppressEvents = false
                spinner.forceLayout()
                layoutChildNow()
            } else if (obj.has("min") || obj.has("max") || obj.has("step") || (activeKind == KIND_SLIDER && obj.has("value"))) {
                ensureChildForKind(KIND_SLIDER)
                if (obj.has("min")) {
                    val m = obj.optDouble("min", sliderMin)
                    if (m.isFinite()) sliderMin = m
                }
                if (obj.has("max")) {
                    val m = obj.optDouble("max", sliderMax)
                    if (m.isFinite()) sliderMax = m
                }
                if (obj.has("step")) {
                    val st = obj.optDouble("step", 0.0)
                    sliderStep = if (st.isFinite() && st > 0.0) st else 0.0
                }
                val sb = childControl as? SeekBar
                if (sb != null && obj.has("value")) {
                    val v = obj.optDouble("value", Double.NaN)
                    if (v.isFinite()) {
                        if (v > sliderMax) sliderMax = v
                        if (v < sliderMin) sliderMin = v
                        val span = (sliderMax - sliderMin).takeIf { it > 0.0 } ?: 1.0
                        val prog = (((v - sliderMin) / span) * 1000.0).roundToInt().coerceIn(0, 1000)
                        suppressEvents = true
                        if (sb.progress != prog) sb.progress = prog
                        suppressEvents = false
                    }
                }
                layoutChildNow()
            }
        } catch (_: Throwable) {
        }
    }

    private fun setAuthorAppearance(author: Boolean) {
        val spinner = childControl as? Spinner ?: return
        if (author == (authorLabel != null)) return
        if (author) {
            spinner.alpha = 0f
            authorLabel = BakeText(context).also {
                it.isClickable = false
                it.isFocusable = false
                it.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            }
        } else {
            spinner.alpha = 1f
            authorLabel?.let { removeView(it) }
            authorLabel = null
        }
        layoutChildNow()
    }

    private fun quantizeSlider(raw: Double): Double {
        val clamped = raw.coerceIn(sliderMin, sliderMax)
        if (sliderStep > 0.0 && sliderStep.isFinite()) {
            val steps = round((clamped - sliderMin) / sliderStep)
            return (sliderMin + steps * sliderStep).coerceIn(sliderMin, sliderMax)
        }
        return clamped
    }

    private fun ensureChildForKind(kind: Int) {
        val effectiveKind = if (kind == KIND_NONE) KIND_TOGGLE else kind
        if (activeKind == effectiveKind && childControl != null) return
        activeKind = effectiveKind
        removeAllViews()
        authorLabel = null
        val created: View = when (effectiveKind) {
            KIND_CHECKBOX -> CheckBox(context).apply {
                minimumWidth = 0
                minimumHeight = 0
                setPadding(0, 0, 0, 0)
                gravity = Gravity.CENTER
                setOnCheckedChangeListener { _, isChecked ->
                    if (!suppressEvents) onToggleListener?.invoke(isChecked)
                }
            }
            KIND_RADIO -> RadioButton(context).apply {
                minimumWidth = 0
                minimumHeight = 0
                setPadding(0, 0, 0, 0)
                gravity = Gravity.CENTER
                setOnCheckedChangeListener { _, isChecked ->
                    if (!suppressEvents) onToggleListener?.invoke(isChecked)
                }
            }
            KIND_SLIDER -> SeekBar(context).apply {
                max = 1000
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                        if (!suppressEvents && fromUser) {
                            val v = quantizeSlider(sliderMin + (progress.toDouble() / 1000.0) * (sliderMax - sliderMin))
                            onSliderInputListener?.invoke(v)
                        }
                    }
                    override fun onStartTrackingTouch(sb: SeekBar?) {}
                    override fun onStopTrackingTouch(sb: SeekBar?) {
                        if (!suppressEvents && sb != null) {
                            val v = quantizeSlider(sliderMin + (sb.progress.toDouble() / 1000.0) * (sliderMax - sliderMin))
                            onSliderChangeListener?.invoke(v)
                        }
                    }
                })
            }
            KIND_SELECT -> object : Spinner(context) {
                // The picker normally defers selection to a parent layout pass. Bake
                // positions children directly, so commit it even when the CSS frame is unchanged.
                override fun setSelection(position: Int) = super.setSelection(position, false)
            }.apply {
                onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                    override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                        if (!suppressEvents && position in selectValues.indices) {
                            onSelectChangeListener?.invoke(position, selectValues[position])
                        }
                    }
                    override fun onNothingSelected(parent: AdapterView<*>?) {}
                }
            }
            KIND_PROGRESS, KIND_METER -> ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate = false
                max = 1000
            }
            KIND_SPINNER -> ProgressBar(context).apply {
                isIndeterminate = true
                if (spinnerArgb ushr 24 != 0) indeterminateTintList = ColorStateList.valueOf(spinnerArgb)
            }
            else -> Switch(context).apply {
                setOnCheckedChangeListener { _, isChecked ->
                    if (!suppressEvents) onToggleListener?.invoke(isChecked)
                }
            }
        }
        childControl = created
        addView(created, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
    }

    private fun layoutChildNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        val c = childControl
        if (c is CheckBox || c is RadioButton) {
            measure(
                MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
            )
            layout(frameL, frameT, frameR, frameB)
            val unspec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            c.measure(unspec, unspec)
            val natW = c.measuredWidth.coerceAtLeast(1)
            val natH = c.measuredHeight.coerceAtLeast(1)
            val cx = (w - natW) / 2
            val cy = (h - natH) / 2
            c.layout(cx, cy, cx + natW, cy + natH)
            val scale = if (natW > w || natH > h) {
                min(w.toFloat() / natW.toFloat(), h.toFloat() / natH.toFloat()).coerceIn(0.25f, 1f)
            } else {
                1f
            }
            c.pivotX = natW / 2f
            c.pivotY = natH / 2f
            c.scaleX = scale
            c.scaleY = scale
            authorLabel?.applyFrame(0, 0, w, h)
            return
        }
        c?.forceLayout()
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
        authorLabel?.applyFrame(0, 0, w, h)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) {
            layoutChildNow()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        // `opacity: 0` hides a control from sight only: Chromium still hit-tests it and exposes it
        // to accessibility (a transparent <select> laid over a drawn field opens the platform's
        // menu). Android drops a view at alpha 0 from accessibility (`View.isVisibleToUser`), so
        // the control keeps alpha 1 and draws nothing instead, as the UIKit host masks it.
        val hidden = drawsNothingAt(opacity)
        if (drawsNothing != hidden) {
            drawsNothing = hidden
            invalidate()
        }
        val a = if (hidden) 1f else opacity
        if (alpha != a) alpha = a
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    /** `opacity: 0`: the control is laid out, pressable and accessible, and draws nothing. */
    internal var drawsNothing = false
        private set

    override fun draw(canvas: Canvas) {
        if (!drawsNothing) super.draw(canvas)
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (!drawsNothing) super.dispatchDraw(canvas)
    }
}

/**
 * Clean Material top navigation header bar (`VIEW_KIND_HEADER`).
 * Renders `title` (with optional `largeTitle` & `subtitle`) and left/right action items with badges.
 */
class BakeHeaderView(context: Context) : LinearLayout(context), BakeFramedView {
    private val density = context.resources.displayMetrics.density
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    internal var lastPayload = ""
        private set
    private var onItemPress: ((String) -> Unit)? = null

    internal var pinnedToRoot = false
    internal var desiredHeightPx: Int = 0
        private set
    internal var isTransparentHeader: Boolean = false
        private set
    internal var isHiddenHeader: Boolean = false
        private set
    internal var headerTitleText: String = ""
        private set
    internal var headerSubtitleText: String? = null
        private set
    internal var headerTintColorStr: String? = null
        private set
    internal var headerLeftItems: JSONArray? = null
        private set
    internal var headerRightItems: JSONArray? = null
        private set
    private var showBackButton: Boolean = false
    private var onBackPress: (() -> Unit)? = null

    init {
        orientation = VERTICAL
        setBackgroundColor(Color.TRANSPARENT)
    }

    fun setHeaderItemHandler(listener: ((String) -> Unit)?) {
        onItemPress = listener
    }

    internal fun setBackButton(visible: Boolean, listener: (() -> Unit)?) {
        val changed = showBackButton != visible
        showBackButton = visible
        onBackPress = listener
        if (changed && lastPayload.startsWith("{")) {
            renderHeaderPayload(lastPayload)
        }
    }

    internal fun applyPinnedFrame(l: Int, t: Int, r: Int, b: Int) {
        val w = max(0, r - l)
        val h = max(0, b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
        layout(l, t, r, b)
    }

    fun applyHeaderPayload(json: String) {
        if (json == lastPayload || !json.startsWith("{")) return
        lastPayload = json
        renderHeaderPayload(json)
    }

    private fun renderHeaderPayload(json: String) {
        try {
            val obj = JSONObject(json)
            val dark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
            val hidden = obj.optBoolean("hidden", false)
            val transparent = obj.optBoolean("transparent", false)
            val bg = if (transparent) {
                Color.TRANSPARENT
            } else {
                parseHeaderCssColorOrNull(obj.optString("backgroundColor", ""))
                    ?: if (dark) 0xFF211F26.toInt() else 0xFFFEF7FF.toInt()
            }
            val titleColor = parseHeaderCssColorOrNull(obj.optString("titleColor", ""))
                ?: if (dark) 0xFFE6E0E9.toInt() else 0xFF1D1B20.toInt()
            val tintStr = obj.optString("tintColor", "").takeIf { it.isNotEmpty() && it != "null" }
            val tintColor = parseHeaderCssColorOrNull(tintStr) ?: titleColor
            val titleText = obj.optString("title", "")
            val subtitleRaw = obj.optString("subtitle", "")
            val subtitleText = if (subtitleRaw.isNotEmpty() && subtitleRaw != "null") subtitleRaw else null
            val largeTitle = obj.optBoolean("largeTitle", false)
            val shadowVisible = obj.optBoolean("shadowVisible", true)
            val leftItems = obj.optJSONArray("leftItems")
            val rightItems = obj.optJSONArray("rightItems")

            isTransparentHeader = transparent
            isHiddenHeader = hidden
            headerTitleText = titleText
            headerSubtitleText = subtitleText
            headerTintColorStr = tintStr
            headerLeftItems = leftItems
            headerRightItems = rightItems
            desiredHeightPx = if (hidden) 0 else ((if (largeTitle) 64 else 56) * density).roundToInt()

            visibility = if (!pinnedToRoot || hidden) GONE else VISIBLE

            setBackgroundColor(bg)
            removeAllViews()

            val padStart = (if (showBackButton) 4 else 8) * density
            val padEnd = 12 * density
            val topRow = LinearLayout(context).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPaddingRelative(padStart.roundToInt(), 0, padEnd.roundToInt(), 0)
            }

            if (showBackButton) {
                val arrow = if (layoutDirection == LAYOUT_DIRECTION_RTL) "arrow.right" else "arrow.left"
                val backItem = JSONObject()
                    .put("id", "__bake_back")
                    .put("systemImage", arrow)
                    .put("title", "Navigate up")
                topRow.addView(buildHeaderActionView(context, backItem, tintColor, density) { onBackPress?.invoke() })
            }
            if (leftItems != null && leftItems.length() > 0) {
                for (i in 0 until leftItems.length()) {
                    val item = leftItems.optJSONObject(i) ?: continue
                    topRow.addView(buildHeaderActionView(context, item, tintColor, density) { id -> onItemPress?.invoke(id) })
                }
            }

            val titleCol = LinearLayout(context).apply {
                orientation = VERTICAL
                gravity = Gravity.CENTER_VERTICAL
                setPaddingRelative((if (showBackButton) 12 else 8).let { (it * density).roundToInt() }, 0, (8 * density).roundToInt(), 0)
            }
            if (titleText.isNotEmpty()) {
                titleCol.addView(TextView(context).apply {
                    text = titleText
                    setTextColor(titleColor)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, if (largeTitle) 22f else 20f)
                    typeface = BakeTypefaceCache.get(if (largeTitle) 700 else 500)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
            }
            if (subtitleText != null) {
                titleCol.addView(TextView(context).apply {
                    text = subtitleText
                    setTextColor(Color.argb(180, Color.red(titleColor), Color.green(titleColor), Color.blue(titleColor)))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
            }
            topRow.addView(titleCol, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))

            if (rightItems != null && rightItems.length() > 0) {
                for (i in 0 until rightItems.length()) {
                    val item = rightItems.optJSONObject(i) ?: continue
                    topRow.addView(buildHeaderActionView(context, item, tintColor, density) { id -> onItemPress?.invoke(id) })
                }
            }
            addView(topRow, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

            if (shadowVisible && !transparent) {
                addView(View(context).apply {
                    setBackgroundColor(if (dark) 0x26FFFFFF else 0x1F000000)
                }, LayoutParams(LayoutParams.MATCH_PARENT, max(1, (1 * density).roundToInt())))
            }
            if (pinnedToRoot) layoutSelfNow()
        } catch (_: Throwable) {
        }
    }

    private fun layoutSelfNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (pinnedToRoot) return
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Clean bottom tab bar (`VIEW_KIND_TABBAR`).
 * Renders `items` (`id`, `title`, `badge`), highlights `selected` with tint color, dispatches `tabselect`.
 */
class BakeTabBarView(context: Context) : LinearLayout(context), BakeFramedView {
    private val density = context.resources.displayMetrics.density
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var lastPayload = ""
    private var firstTabId: String? = null
    private var onTabSelect: ((Int, String) -> Unit)? = null
    internal var pinnedToRoot: Boolean = false
    internal var interactive: Boolean = true
    internal var desiredHeightPx: Int = 0

    init {
        orientation = HORIZONTAL
        contentDescription = "Tab bar"
        setBackgroundColor(Color.TRANSPARENT)
    }

    fun setTabSelectHandler(listener: ((Int, String) -> Unit)?) {
        onTabSelect = listener
    }

    internal fun selectFirstTab(): Boolean {
        val id = firstTabId ?: return false
        val listener = onTabSelect ?: return false
        if (!interactive || visibility != VISIBLE || childCount == 0 || !getChildAt(0).isEnabled) return false
        listener.invoke(0, id)
        return true
    }

    fun applyTabBarPayload(json: String) {
        if (json == lastPayload || !json.startsWith("{")) return
        lastPayload = json
        try {
            val obj = JSONObject(json)
            val hidden = obj.optBoolean("hidden", false)
            visibility = if (hidden) GONE else VISIBLE
            val items = obj.optJSONArray("items") ?: JSONArray()
            val selectedId = obj.optString("selected")
            val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            val tint = parseCssColorOrNull(obj.optString("tintColor"))
            val idle = parseCssColorOrNull(obj.optString("inactiveTintColor"))
                ?: if (dark) 0xffcac4d0.toInt() else 0xff49454f.toInt()
            val indicator = tint?.let { (it and 0x00ffffff) or 0x33000000 }
                ?: if (dark) 0xff4a4458.toInt() else 0xffe8def8.toInt()
            setBackgroundColor(parseCssColorOrNull(obj.optString("backgroundColor"))
                ?: if (dark) 0xff211f26.toInt() else 0xfff3edf7.toInt())
            while (childCount > items.length()) removeViewAt(childCount - 1)
            while (childCount < items.length()) addView(BakeTabItem(context), LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
            firstTabId = if (items.length() > 0) items.getJSONObject(0).optString("id", "0") else null
            for (i in 0 until items.length()) {
                val item = items.getJSONObject(i)
                val id = item.optString("id", "$i")
                val active = id == selectedId
                val tab = getChildAt(i) as BakeTabItem
                tab.bind(
                    item, id, active, obj.optBoolean("labeled", true),
                    if (!active) idle else tint ?: if (dark) 0xffe8def8.toInt() else 0xff1d192b.toInt(),
                    if (!active) idle else tint ?: if (dark) 0xffe6e0e9.toInt() else 0xff1d1b20.toInt(),
                    indicator,
                )
                tab.setOnClickListener { if (interactive && it.isEnabled) onTabSelect?.invoke(i, id) }
            }
            layoutSelfNow()
        } catch (_: Throwable) {
        }
    }

    private fun layoutSelfNow() {
        val w = max(0, frameR - frameL)
        val h = max(0, frameB - frameT)
        if (w <= 0 || h <= 0) return
        measure(
            MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY),
        )
        layout(frameL, frameT, frameR, frameB)
    }

    internal fun applyPinnedFrame(
        l: Int,
        t: Int,
        r: Int,
        b: Int,
        bottomInsetPx: Int,
        leftInsetPx: Int = 0,
        rightInsetPx: Int = 0,
        forceLayout: Boolean = false,
    ) {
        val padChanged = paddingLeft != leftInsetPx || paddingRight != rightInsetPx || paddingBottom != bottomInsetPx
        if (padChanged) {
            setPadding(leftInsetPx, 0, rightInsetPx, bottomInsetPx)
        }
        val changed = forceLayout || isLayoutRequested || padChanged || frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t) || left != l || top != t || right != r || bottom != b
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        desiredHeightPx = max(0, b - t)
        if (pinnedToRoot) return
        val changed = frameL != l || frameT != t || frameR != r || frameB != b ||
            width != (r - l) || height != (b - t)
        frameL = l; frameT = t; frameR = r; frameB = b
        if (changed) layoutSelfNow()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        if (bgAlpha != 0) setBackgroundColor(bgArgb)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }
}

/**
 * Overlay modal/dialog container (`VIEW_KIND_MODAL`) with backdrop scrim tap dismiss.
 */
class BakeModalView(context: Context) : BakeView(context) {
    private val density = context.resources.displayMetrics.density
    private var onDismissListener: (() -> Unit)? = null
    internal var lightDismissEnabled: Boolean = false

    init {
        translationZ = 24f * density
    }

    fun setDismissHandler(listener: (() -> Unit)?) {
        onDismissListener = listener
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (lightDismissEnabled && event.actionMasked == MotionEvent.ACTION_UP) {
            val x = event.x
            val y = event.y
            var hitChild = false
            for (i in 0 until childCount) {
                val c = getChildAt(i)
                if (c.visibility == VISIBLE && x >= c.left && x <= c.right && y >= c.top && y <= c.bottom) {
                    hitChild = true
                    break
                }
            }
            if (!hitChild) {
                onDismissListener?.invoke()
                return true
            }
        }
        return super.onTouchEvent(event)
    }
}

/**
 * Native video player (`VIEW_KIND_VIDEO`) backed by Android `VideoView` with optional poster & controls.
 */
class BakeVideoView(context: Context) : FrameLayout(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)
    private val videoView = VideoView(context)
    private val posterView = BakeImageView(context)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var currentSrc = ""
    private var muted = false
    private var volume = 1f
    private var loop = false
    private var autoplay = false
    private var pendingPlay = false
    private var isPrepared = false
    private var isEnded = false
    private var lastDurationSec = 0.0
    private var lastVideoWidth = 0
    private var lastVideoHeight = 0
    private var mediaPlayer: MediaPlayer? = null
    private var onMediaEventListener: ((type: String, detail: Map<String, Any?>) -> Unit)? = null
    internal var onNaturalSize: ((wDp: Float, hDp: Float) -> Unit)? = null
    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null

    private var timeUpdateRunning = false
    private val timeUpdateRunnable = object : Runnable {
        override fun run() {
            if (!timeUpdateRunning) return
            if (isPrepared && runCatching { videoView.isPlaying }.getOrDefault(false)) {
                emitMediaEvent("timeupdate")
                mainHandler.postDelayed(this, 250L)
            } else {
                timeUpdateRunning = false
            }
        }
    }

    init {
        setBackgroundColor(Color.BLACK)
        addView(videoView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
        addView(posterView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        posterView.visibility = GONE
        videoView.setOnPreparedListener { mp ->
            mediaPlayer = mp
            isPrepared = true
            isEnded = false
            mp.isLooping = loop
            applyEffectiveVolume()
            lastDurationSec = if (mp.duration > 0) mp.duration / 1000.0 else 0.0
            lastVideoWidth = mp.videoWidth
            lastVideoHeight = mp.videoHeight
            if (lastVideoWidth > 0 && lastVideoHeight > 0) {
                onNaturalSize?.invoke(lastVideoWidth.toFloat(), lastVideoHeight.toFloat())
            }
            posterView.visibility = GONE
            emitMediaEvent("loadedmetadata")
            if (autoplay || pendingPlay) {
                pendingPlay = false
                play()
            }
        }
        videoView.setOnCompletionListener {
            if (!loop) {
                isEnded = true
                stopTimeUpdates()
                emitMediaEvent("timeupdate")
                emitMediaEvent("pause")
                emitMediaEvent("ended")
            }
        }
        videoView.setOnErrorListener { _, what, extra ->
            isPrepared = false
            stopTimeUpdates()
            emitMediaEvent("error", "MediaPlayer error ($what, $extra)")
            true
        }
    }

    internal fun setMediaEventHandler(listener: ((type: String, detail: Map<String, Any?>) -> Unit)?) {
        onMediaEventListener = listener
    }

    private fun applyEffectiveVolume() {
        val vol = if (muted) 0f else volume.coerceIn(0f, 1f)
        runCatching { mediaPlayer?.setVolume(vol, vol) }
    }

    private fun startTimeUpdates() {
        if (!timeUpdateRunning) {
            timeUpdateRunning = true
            mainHandler.removeCallbacks(timeUpdateRunnable)
            mainHandler.postDelayed(timeUpdateRunnable, 250L)
        }
    }

    private fun stopTimeUpdates() {
        timeUpdateRunning = false
        mainHandler.removeCallbacks(timeUpdateRunnable)
    }

    private fun emitMediaEvent(type: String, errorMsg: String? = null) {
        val listener = onMediaEventListener ?: return
        val curMs = if (isPrepared) runCatching { videoView.currentPosition }.getOrDefault(0) else 0
        val durMs = if (isPrepared) runCatching { videoView.duration }.getOrDefault(-1) else -1
        val curSec = curMs.coerceAtLeast(0) / 1000.0
        val durSec = if (durMs > 0) durMs / 1000.0 else lastDurationSec
        val isPaused = when (type) {
            "play" -> false
            "pause", "ended" -> true
            else -> !runCatching { videoView.isPlaying }.getOrDefault(false)
        }
        val detail = linkedMapOf<String, Any?>(
            "currentTime" to curSec,
            "duration" to if (durSec > 0.0 && durSec.isFinite()) durSec else null,
            "paused" to isPaused,
            "ended" to isEnded,
            "videoWidth" to lastVideoWidth.toDouble(),
            "videoHeight" to lastVideoHeight.toDouble(),
        )
        if (errorMsg != null) {
            detail["error"] = errorMsg
        }
        listener(type, detail)
    }

    internal fun play() {
        isEnded = false
        if (isPrepared) {
            posterView.visibility = GONE
            videoView.start()
            startTimeUpdates()
            emitMediaEvent("play")
        } else {
            pendingPlay = true
            runCatching { videoView.start() }
            emitMediaEvent("play")
        }
    }

    internal fun pause() {
        pendingPlay = false
        if (runCatching { videoView.isPlaying }.getOrDefault(false)) {
            videoView.pause()
        }
        stopTimeUpdates()
        emitMediaEvent("pause")
    }

    internal fun seek(seconds: Double) {
        if (!seconds.isFinite()) return
        val ms = (seconds.coerceAtLeast(0.0) * 1000.0).roundToInt()
        isEnded = false
        runCatching { videoView.seekTo(ms) }
        emitMediaEvent("timeupdate")
    }

    internal fun setMuted(isMuted: Boolean) {
        muted = isMuted
        applyEffectiveVolume()
    }

    internal fun setVolume(vol: Float) {
        if (!vol.isFinite()) return
        volume = vol.coerceIn(0f, 1f)
        applyEffectiveVolume()
    }

    internal fun setLoop(isLoop: Boolean) {
        loop = isLoop
        runCatching { mediaPlayer?.isLooping = loop }
    }

    fun applyVideoPayload(json: String) {
        if (!json.startsWith("{")) return
        try {
            val obj = JSONObject(json)
            val src = obj.optString("src", "")
            val poster = obj.optString("poster", "")
            muted = obj.optBoolean("muted", false)
            loop = obj.optBoolean("loop", false)
            autoplay = obj.optBoolean("autoplay", false)
            if (obj.has("volume")) {
                val v = obj.optDouble("volume", 1.0)
                if (v.isFinite()) volume = v.toFloat().coerceIn(0f, 1f)
            }
            val controls = obj.optBoolean("controls", true)

            mediaPlayer?.let { mp ->
                mp.isLooping = loop
                applyEffectiveVolume()
            }

            if (controls) {
                val mc = MediaController(context)
                mc.setAnchorView(videoView)
                videoView.setMediaController(mc)
            } else {
                videoView.setMediaController(null)
            }

            if (poster.isNotEmpty()) {
                posterView.bundleAssetPrefix = bundleAssetPrefix
                posterView.bundleDir = bundleDir
                posterView.applySource(poster, 0)
                posterView.visibility = VISIBLE
            } else {
                posterView.visibility = GONE
            }

            if (src != currentSrc) {
                currentSrc = src
                isPrepared = false
                isEnded = false
                stopTimeUpdates()
                if (src.isEmpty()) {
                    videoView.stopPlayback()
                } else {
                    val uri = resolveVideoUri(src)
                    if (uri != null) {
                        videoView.setVideoURI(uri)
                        if (autoplay) {
                            pendingPlay = true
                            videoView.start()
                        }
                    } else {
                        emitMediaEvent("error", "Unable to resolve video source: $src")
                    }
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun resolveVideoUri(src: String): Uri? {
        return try {
            when {
                src.startsWith("http://") || src.startsWith("https://") || src.startsWith("content://") || src.startsWith("file://") -> {
                    Uri.parse(src)
                }
                else -> {
                    val rel = src.removePrefix("asset://").trimStart('/')
                    val dir = bundleDir
                    if (dir != null) {
                        val f1 = File(dir, "assets/$rel")
                        if (f1.isFile) return Uri.fromFile(f1)
                        val f2 = File(dir, rel)
                        if (f2.isFile) return Uri.fromFile(f2)
                    }
                    val prefix = bundleAssetPrefix?.trimEnd('/')
                    val candidates = listOfNotNull(
                        prefix?.let { "$it/assets/$rel" },
                        prefix?.let { "$it/$rel" },
                        "assets/$rel",
                        rel,
                    )
                    for (assetPath in candidates) {
                        try {
                            context.assets.open(assetPath).use { input ->
                                val outFile = File(context.cacheDir, "bake_vid_${assetPath.hashCode()}_${rel.substringAfterLast('/')}")
                                if (!outFile.isFile || outFile.length() == 0L) {
                                    FileOutputStream(outFile).use { output -> input.copyTo(output) }
                                }
                                return Uri.fromFile(outFile)
                            }
                        } catch (_: Throwable) {
                        }
                    }
                    null
                }
            }
        } catch (_: Throwable) {
            null
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(max(0, r - l), MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(max(0, b - t), MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        stopTimeUpdates()
        isPrepared = false
        videoView.stopPlayback()
        mediaPlayer = null
    }
}

/**
 * Native vertical + horizontal scroll container with OverScroller, StickyConstraint tracking,
 * core scroll offset syncing, and Choreographer-throttled scroll event dispatch.
 */
class BakeScroll(context: Context) : BakeView(context) {
    internal var boxPassesTouches = false
    internal var scrollLimit: ((horizontal: Boolean) -> Float)? = null
    private val scroller = OverScroller(context)
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val minFlingVelocity = ViewConfiguration.get(context).scaledMinimumFlingVelocity
    private val maxFlingVelocity = ViewConfiguration.get(context).scaledMaximumFlingVelocity
    private val density = context.resources.displayMetrics.density

    private var velocityTracker: VelocityTracker? = null
    private var isDragging = false
    private var dragHorizontal = false
    private var downX = 0f
    private var downY = 0f
    private var lastX = 0f
    private var lastY = 0f

    private var scrollListener: ((Double) -> Unit)? = null
    private var scrollDetailListener: ((xDp: Float, yDp: Float, heightDp: Float) -> Unit)? = null
    private var frameCallbackPosted = false
    private var lastDispatchedScrollX = Int.MIN_VALUE
    private var lastDispatchedScrollY = Int.MIN_VALUE

    internal var scrollLocked: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            if (value) {
                if (!scroller.isFinished) scroller.abortAnimation()
                isDragging = false
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }

    private val frameCallback = Choreographer.FrameCallback {
        frameCallbackPosted = false
        stepFlingAndDispatch()
    }

    internal var alwaysClipToBounds: Boolean = false

    init {
        box.overflowClip = true
        clipChildren = false
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (alwaysClipToBounds && !box.overflowClip && width > 0 && height > 0) {
            val save = canvas.save()
            canvas.clipRect(scrollX, scrollY, scrollX + width, scrollY + height)
            super.dispatchDraw(canvas)
            canvas.restoreToCount(save)
        } else {
            super.dispatchDraw(canvas)
        }
    }

    /** The box (background, border) stays on the visible box while the content scrolls. */
    override fun onDraw(canvas: Canvas) {
        val save = canvas.save()
        canvas.translate(scrollX.toFloat(), scrollY.toFloat())
        super.onDraw(canvas)
        canvas.restoreToCount(save)
    }

    fun setScrollHandler(listener: ((Double) -> Unit)?) {
        scrollListener = listener
    }

    internal fun setScrollDetailHandler(listener: ((xDp: Float, yDp: Float, heightDp: Float) -> Unit)?) {
        scrollDetailListener = listener
    }

    fun updateStickyDescendants() {
        BakeStickyHelper.applyStickyInScroll(this, scrollX, scrollY, width, height, density)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        updateStickyDescendants()
    }

    override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
        super.onScrollChanged(l, t, oldl, oldt)
        updateStickyDescendants()
    }

    fun scrollToDp(xDp: Float, yDp: Float, animated: Boolean) {
        val tx = clampScrollX((xDp * density).roundToInt())
        val ty = clampScrollY((yDp * density).roundToInt())
        if (animated) {
            scroller.startScroll(scrollX, scrollY, tx - scrollX, ty - scrollY, 250)
            scheduleFrameStep()
        } else {
            if (!scroller.isFinished) scroller.abortAnimation()
            scrollTo(tx, ty)
            updateStickyDescendants()
            dispatchScrollIfChanged()
        }
    }

    private fun maxScrollX(): Int {
        scrollLimit?.let { return (it(true) * density).roundToInt() }
        if (childCount == 0) return 0
        var maxRight = 0
        for (i in 0 until childCount) {
            val r = getChildAt(i).right
            if (r > maxRight) maxRight = r
        }
        return max(0, maxRight - width)
    }

    private fun maxScrollY(): Int {
        scrollLimit?.let { return (it(false) * density).roundToInt() }
        if (childCount == 0) return 0
        var maxBottom = 0
        for (i in 0 until childCount) {
            val b = getChildAt(i).bottom
            if (b > maxBottom) maxBottom = b
        }
        return max(0, maxBottom - height)
    }

    private fun clampScrollX(x: Int): Int = x.coerceIn(0, maxScrollX())

    private fun clampScrollY(y: Int): Int = y.coerceIn(0, maxScrollY())

    // The scroll extent Android's own views read (canScrollVertically, accessibility).
    override fun computeVerticalScrollRange(): Int = height + maxScrollY()
    override fun computeVerticalScrollOffset(): Int = scrollY
    override fun computeVerticalScrollExtent(): Int = height
    override fun computeHorizontalScrollRange(): Int = width + maxScrollX()
    override fun computeHorizontalScrollOffset(): Int = scrollX
    override fun computeHorizontalScrollExtent(): Int = width

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        if (scrollLocked) return
        val maxY = maxScrollY()
        val maxX = maxScrollX()
        info.isScrollable = maxY > 0 || maxX > 0
        val down = BakeScrollAccess.canMove(scrollY, maxY, forward = true)
        val up = BakeScrollAccess.canMove(scrollY, maxY, forward = false)
        val right = BakeScrollAccess.canMove(scrollX, maxX, forward = true)
        val left = BakeScrollAccess.canMove(scrollX, maxX, forward = false)
        if (down || right) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
        if (up || left) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
        if (down) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN)
        if (up) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP)
        if (right) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT)
        if (left) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT)
    }

    override fun performAccessibilityAction(action: Int, arguments: android.os.Bundle?): Boolean {
        if (scrollLocked) return super.performAccessibilityAction(action, arguments)
        val maxY = maxScrollY()
        val maxX = maxScrollX()
        val vertical = maxY > 0
        val (horizontal, forward) = when (action) {
            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> !vertical to true
            AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> !vertical to false
            android.R.id.accessibilityActionScrollDown -> false to true
            android.R.id.accessibilityActionScrollUp -> false to false
            android.R.id.accessibilityActionScrollRight -> true to true
            android.R.id.accessibilityActionScrollLeft -> true to false
            else -> return super.performAccessibilityAction(action, arguments)
        }
        val tx = if (horizontal) BakeScrollAccess.pageStep(scrollX, maxX, width, forward) else scrollX
        val ty = if (horizontal) scrollY else BakeScrollAccess.pageStep(scrollY, maxY, height, forward)
        if (tx == scrollX && ty == scrollY) return false
        scrollToDp(tx / density, ty / density, animated = false)
        return true
    }

    private fun scheduleFrameStep() {
        if (!frameCallbackPosted) {
            frameCallbackPosted = true
            Choreographer.getInstance().postFrameCallback(frameCallback)
        }
    }

    private fun dispatchScrollIfChanged() {
        val curX = scrollX
        val curY = scrollY
        if (curX != lastDispatchedScrollX || curY != lastDispatchedScrollY) {
            lastDispatchedScrollX = curX
            lastDispatchedScrollY = curY
            val xDp = curX.toFloat() / density
            val yDp = curY.toFloat() / density
            val hDp = height.toFloat() / density
            scrollDetailListener?.invoke(xDp, yDp, hDp)
            scrollListener?.invoke(yDp.toDouble())
        }
    }

    private fun stepFlingAndDispatch() {
        if (scroller.computeScrollOffset()) {
            val nextX = clampScrollX(scroller.currX)
            val nextY = clampScrollY(scroller.currY)
            if (nextX != scrollX || nextY != scrollY) {
                scrollTo(nextX, nextY)
                updateStickyDescendants()
            }
            if (!scroller.isFinished && nextX == scroller.currX && nextY == scroller.currY) {
                scheduleFrameStep()
            } else if (nextX != scroller.currX || nextY != scroller.currY) {
                scroller.abortAnimation()
            }
        }
        dispatchScrollIfChanged()
    }

    private var downAllowedAxes = 3
    private var innerScroll: BakeScroll? = null
    private var innerDragging = false

    private fun canConsumeDrag(horizontal: Boolean, delta: Float): Boolean {
        if (scrollLocked) return false
        val offset = if (horizontal) scrollX else scrollY
        return if (delta > 0) offset > 0 else offset < (if (horizontal) maxScrollX() else maxScrollY())
    }

    private fun touchActionAllowedAxes(mask: Int): Int = when {
        (mask and BakeTouchAction.NONE) != 0 -> 0
        else -> {
            val px = (mask and BakeTouchAction.PAN_X) != 0
            val py = (mask and BakeTouchAction.PAN_Y) != 0
            when {
                px && py -> 3
                px -> 1
                py -> 2
                else -> 3
            }
        }
    }

    private fun hitAllowedTouchAxes(view: View, x: Float, y: Float, inheritedAxes: Int): Int {
        if (view.visibility != VISIBLE) return -1
        if (x < 0f || y < 0f || x >= view.width || y >= view.height) return -1
        if (view is BakeScroll && view !== this) innerScroll = view
        val mask = BakeTouchAction.get(view)
        val merged = inheritedAxes and touchActionAllowedAxes(mask)
        if (merged == 0) return 0
        if (view is ViewGroup) {
            val sx = view.scrollX
            val sy = view.scrollY
            for (i in view.childCount - 1 downTo 0) {
                val c = view.getChildAt(i)
                val cx = x + sx - c.left - c.translationX
                val cy = y + sy - c.top - c.translationY
                val hit = hitAllowedTouchAxes(c, cx, cy, merged)
                if (hit != -1) return hit
            }
        }
        return merged
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (scrollLocked) {
            if (!scroller.isFinished) scroller.abortAnimation()
            isDragging = false
            return false
        }
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (!scroller.isFinished) scroller.abortAnimation()
                downX = ev.x; lastX = ev.x
                downY = ev.y; lastY = ev.y
                isDragging = false
                dragHorizontal = false
                innerScroll = null
                innerDragging = false
                val hit = hitAllowedTouchAxes(this, ev.x, ev.y, 3)
                downAllowedAxes = if (hit >= 0) hit else 3
                velocityTracker?.recycle()
                velocityTracker = VelocityTracker.obtain().apply { addMovement(ev) }
                return false
            }
            MotionEvent.ACTION_MOVE -> {
                if (downAllowedAxes == 0 || innerDragging) return false
                velocityTracker?.addMovement(ev)
                val adx = abs(ev.x - downX)
                val ady = abs(ev.y - downY)
                // The page sees MOVE before its descendants. Give the innermost scroller
                // first refusal, and keep the gesture there even if it reaches an edge.
                if (innerScroll != null && max(adx, ady) > touchSlop) {
                    val horizontal = adx > ady
                    val delta = if (horizontal) ev.x - downX else ev.y - downY
                    if (innerScroll?.canConsumeDrag(horizontal, delta) == true) {
                        innerDragging = true
                        return false
                    }
                }
                val canH = (downAllowedAxes and 1) != 0 && maxScrollX() > 0
                val canV = (downAllowedAxes and 2) != 0 && maxScrollY() > 0
                if (canH && adx > touchSlop && (!canV || adx > ady)) {
                    isDragging = true
                    dragHorizontal = true
                    lastX = ev.x
                    lastY = ev.y
                    dismissKeyboardForUserInteraction(this)
                    return true
                }
                if (canV && ady > touchSlop) {
                    isDragging = true
                    dragHorizontal = false
                    lastX = ev.x
                    lastY = ev.y
                    dismissKeyboardForUserInteraction(this)
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                isDragging = false
                downAllowedAxes = 3
                innerScroll = null
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }
        return false
    }

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        if (dispatchOverflowTouch(ev)) return true
        if (scrollLocked) {
            return false
        }
        if (velocityTracker == null) velocityTracker = VelocityTracker.obtain()
        velocityTracker?.addMovement(ev)
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (!scroller.isFinished) scroller.abortAnimation()
                downX = ev.x; lastX = ev.x
                downY = ev.y; lastY = ev.y
                // A fixed page stays above its siblings even when its content fits the viewport.
                return !boxPassesTouches && (maxScrollX() > 0 || maxScrollY() > 0 || BakeStickyHelper.isFixed(this))
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = lastX - ev.x
                val dy = lastY - ev.y
                lastX = ev.x
                lastY = ev.y
                if (!isDragging) {
                    val adx = abs(ev.x - downX)
                    val ady = abs(ev.y - downY)
                    if (adx > touchSlop && maxScrollX() > 0 && (maxScrollY() == 0 || adx > ady)) {
                        isDragging = true
                        dragHorizontal = true
                        dismissKeyboardForUserInteraction(this)
                    } else if (ady > touchSlop && maxScrollY() > 0) {
                        isDragging = true
                        dragHorizontal = false
                        dismissKeyboardForUserInteraction(this)
                    }
                }
                val nextX = if (dragHorizontal || maxScrollY() == 0) clampScrollX(scrollX + dx.roundToInt()) else scrollX
                val nextY = if (!dragHorizontal || maxScrollX() == 0) clampScrollY(scrollY + dy.roundToInt()) else scrollY
                if (nextX != scrollX || nextY != scrollY) {
                    scrollTo(nextX, nextY)
                    updateStickyDescendants()
                    scheduleFrameStep()
                }
                return true
            }
            MotionEvent.ACTION_UP -> {
                velocityTracker?.computeCurrentVelocity(1000, maxFlingVelocity.toFloat())
                val vx = velocityTracker?.xVelocity ?: 0f
                val vy = velocityTracker?.yVelocity ?: 0f
                val flingX = if (dragHorizontal && abs(vx) >= minFlingVelocity) (-vx).roundToInt() else 0
                val flingY = if (!dragHorizontal && abs(vy) >= minFlingVelocity) (-vy).roundToInt() else 0
                if (flingX != 0 || flingY != 0) {
                    scroller.fling(scrollX, scrollY, flingX, flingY, 0, maxScrollX(), 0, maxScrollY())
                    scheduleFrameStep()
                } else {
                    stepFlingAndDispatch()
                }
                isDragging = false
                velocityTracker?.recycle()
                velocityTracker = null
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                isDragging = false
                velocityTracker?.recycle()
                velocityTracker = null
                return true
            }
        }
        return super.onTouchEvent(ev)
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        if (frameCallbackPosted) {
            Choreographer.getInstance().removeFrameCallback(frameCallback)
            frameCallbackPosted = false
        }
        scroller.abortAnimation()
        velocityTracker?.recycle()
        velocityTracker = null
    }
}

/**
 * Dismisses the active soft keyboard and clears focus from a focused [EditText] when the user
 * drags a scrollable container or taps outside the field (matching Chromium/mobile behavior).
 */
internal fun dismissKeyboardForUserInteraction(source: View) {
    val focused = source.rootView?.findFocus() as? EditText ?: return
    if (focused === source) return
    endEditing(focused, source)
}

/**
 * Clears [focused]'s focus and hides the soft keyboard. In touch mode a plain clearFocus() hands
 * focus to the first focusable view, often another field that keeps the keyboard up; the root
 * blocks its descendants while the focus clears so nothing takes it.
 */
internal fun endEditing(focused: EditText, source: View = focused) {
    val root = source.rootView
    val rootGroup = root as? ViewGroup
    val prevFocusability = rootGroup?.descendantFocusability
    if (rootGroup != null) {
        rootGroup.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    }
    try {
        focused.clearFocus()
    } finally {
        if (rootGroup != null && prevFocusability != null) {
            rootGroup.descendantFocusability = prevFocusability
        }
    }
    val imm = source.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager
    val token = focused.windowToken ?: source.windowToken
    if (token != null) {
        imm?.hideSoftInputFromWindow(token, 0)
    }
}
