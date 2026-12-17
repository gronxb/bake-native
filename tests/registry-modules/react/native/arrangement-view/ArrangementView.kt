package bakenative.app.arrangement

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.bakenative.BakeNativeCustomView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

class ArrangementView(context: Context) : ViewGroup(context), BakeNativeCustomView {
    private var emit: ((String, String?) -> Unit)? = null
    private var config = JSONObject()
    private var folds = emptyList<FoldBox>()
    private var tracking: Job? = null
    private var last: String? = null
    private val location = IntArray(2)
    private val movement = ViewTreeObserver.OnScrollChangedListener { refresh() }

    override fun setCustomEventEmitter(emitter: ((String, String?) -> Unit)?) {
        emit = emitter
        last = null
    }
    override fun applyCustomPayload(payload: String) {
        val parsed = runCatching { JSONObject(payload) }.getOrNull() ?: return
        config = parsed
        refresh()
    }
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnScrollChangedListener(movement)
        ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets -> post { refresh() }; insets }
        post { refresh() }
        val owner = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
            .filterIsInstance<Activity>().firstOrNull() ?: return
        tracking = CoroutineScope(Dispatchers.Main.immediate).launch {
            WindowInfoTracker.getOrCreate(owner).windowLayoutInfo(owner).collect { layout ->
                folds = layout.displayFeatures.filterIsInstance<FoldingFeature>().map {
                    val r = it.bounds
                    FoldBox(Box(r.left, r.top, r.right, r.bottom),
                        it.orientation == FoldingFeature.Orientation.VERTICAL, it.isSeparating,
                        it.state == FoldingFeature.State.FLAT)
                }
                refresh()
            }
        }
    }
    override fun onDetachedFromWindow() {
        tracking?.cancel()
        tracking = null
        viewTreeObserver.removeOnScrollChangedListener(movement)
        ViewCompat.setOnApplyWindowInsetsListener(this, null)
        folds = emptyList()
        last = null
        super.onDetachedFromWindow()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = refresh()

    private fun refresh() {
        if (!isAttachedToWindow || width <= 0 || height <= 0) return
        getLocationInWindow(location)
        val area = Box(location[0], location[1], location[0] + width, location[1] + height)
        val density = resources.displayMetrics.density.toDouble().takeIf { it > 0.0 } ?: 1.0
        val pairedFolds = folds.mapNotNull { original -> original.inside(area)?.let { original to it } }
        val visible = pairedFolds.map { it.second }
        val observer = config.optBoolean("observeOnly")
        val rawGap = config.optDouble("hingeGap", 24.0)
        val hingeGapDp = if (rawGap.isFinite() && rawGap >= 0.0) rawGap else 24.0
        val options = ArrangementOptions(
            optStringOrDefault(config, "arrangement", "split") == "overlay",
            optStringOrDefault(config, "axes", "both"),
            optStringOrDefault(config, "primaryEdge", "leading"),
            optStringOrDefault(config, "hingePolicy", "avoidSeparating"),
            (hingeGapDp * density).roundToInt(),
            (600 * density).roundToInt(),
            layoutDirection == View.LAYOUT_DIRECTION_RTL,
        )
        val panes = if (observer) PaneBounds(area, null, false) else arrange(area, visible, options)
        if (!observer && (!options.overlay || panes.hingeSplit)) {
            position(getChildAt(0), panes.primary, area)
            position(getChildAt(1), panes.secondary, area)
        }
        val snapshot = geometrySnapshot(area, density, pairedFolds, panes).toString()
        if (!config.optBoolean("mounted") || snapshot == last || emit == null) return
        last = snapshot
        post {
            if (last == snapshot && isAttachedToWindow) {
                emit?.invoke("geometry", JSONObject().put("snapshot", snapshot).toString())
            }
        }
    }

    private fun position(child: View?, box: Box?, area: Box) {
        if (child == null) return
        if (box == null) { child.layout(0, 0, 0, 0); return }
        child.layout(box.left - area.left, box.top - area.top, box.right - area.left, box.bottom - area.top)
    }

    private fun optStringOrDefault(obj: JSONObject, key: String, fallback: String): String =
        if (!obj.has(key) || obj.isNull(key)) fallback else obj.optString(key, fallback).ifEmpty { fallback }

    private fun geometrySnapshot(area: Box, scale: Double, pairedFolds: List<Pair<FoldBox, FoldBox>>, panes: PaneBounds): JSONObject {
        fun Box.rect(x: Int = area.left, y: Int = area.top) = JSONObject()
            .put("x", (left - x) / scale).put("y", (top - y) / scale)
            .put("width", width / scale).put("height", height / scale)
        val insets = ViewCompat.getRootWindowInsets(this)
        val bars = insets?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val safe = JSONObject()
            .put("left", ((bars?.left ?: 0) - area.left).coerceIn(0, width) / scale)
            .put("top", ((bars?.top ?: 0) - area.top).coerceIn(0, height) / scale)
            .put("right", (area.right - rootView.width + (bars?.right ?: 0)).coerceIn(0, width) / scale)
            .put("bottom", (area.bottom - rootView.height + (bars?.bottom ?: 0)).coerceIn(0, height) / scale)
        val cuts = insets?.displayCutout?.boundingRects.orEmpty().mapNotNull {
            area.clip(Box(it.left, it.top, it.right, it.bottom))?.rect()
        }
        val regions = pairedFolds.map { (original, fold) ->
            fold.box.rect().put("window", original.box.rect(0, 0))
                .put("orientation", if (fold.vertical) "vertical" else "horizontal")
                .put("separating", fold.separating).put("state", if (fold.flat) "flat" else "halfOpen")
        }
        val system = JSONObject().put("width", width / scale).put("height", height / scale)
            .put("safeArea", safe).put("folds", JSONArray(regions)).put("occlusions", JSONArray(cuts))
            .put("horizontalSizeClass", JSONObject.NULL).put("verticalBarEdge", JSONObject.NULL)
        return JSONObject().put("system", system).put("primary", panes.primary.rect())
            .put("secondary", panes.secondary?.rect() ?: JSONObject.NULL).put("hingeSplit", panes.hingeSplit)
    }
}
