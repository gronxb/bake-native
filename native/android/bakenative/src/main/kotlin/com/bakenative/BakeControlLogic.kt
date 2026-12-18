package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

internal data class BakeSelectPayload(
    val values: List<String>,
    val labels: List<String>,
    val selectedIndex: Int,
)

internal data class BakeSliderPayload(
    val min: Double,
    val max: Double,
    val step: Double,
    val value: Double?,
)

internal data class BakeCheckableActivationPlan(
    val wasChecked: Boolean,
    val nextChecked: Boolean,
    val stateChanged: Boolean,
)

/**
 * Pure value quantization, progress scaling, and payload parsing for native controls.
 */
internal object BakeControlLogic {
    fun quantizeSliderValue(raw: Double, min: Double, max: Double, step: Double): Double {
        val clamped = raw.coerceIn(min, max)
        if (step > 0.0 && step.isFinite()) {
            val steps = round((clamped - min) / step)
            return (min + steps * step).coerceIn(min, max)
        }
        return clamped
    }

    fun sliderValueToProgress(value: Double, min: Double, max: Double): Int {
        val span = (max - min).takeIf { it > 0.0 } ?: 1.0
        return (((value - min) / span) * 1000.0).roundToInt().coerceIn(0, 1000)
    }

    fun progressToSliderValue(progress: Int, min: Double, max: Double, step: Double): Double =
        quantizeSliderValue(min + (progress.toDouble() / 1000.0) * (max - min), min, max, step)

    fun normalizeProgressFraction(numericValue: Double, fallbackText: String): Int {
        val v = numericValue.takeIf { it.isFinite() } ?: fallbackText.toDoubleOrNull() ?: 0.0
        val frac = if (v > 1.0) (v / 100.0) else v
        return (frac.coerceIn(0.0, 1.0) * 1000.0).roundToInt()
    }

    fun parseSelectPayload(obj: JSONObject, fallbackSelectedValue: String?): BakeSelectPayload {
        val arr = obj.optJSONArray("options") ?: JSONArray()
        val values = ArrayList<String>(arr.length())
        val labels = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val item = arr.opt(i)
            when (item) {
                is JSONObject -> {
                    val v = item.optString("value", item.optString("label", ""))
                    val l = item.optString("label", v)
                    values.add(v)
                    labels.add(l)
                }
                else -> {
                    val s = item?.toString() ?: ""
                    values.add(s)
                    labels.add(s)
                }
            }
        }
        val targetVal = obj.optString("value", fallbackSelectedValue ?: "")
        val idx = values.indexOf(targetVal).coerceAtLeast(0)
        return BakeSelectPayload(values, labels, idx)
    }

    fun parseSliderPayload(
        obj: JSONObject,
        currentMin: Double,
        currentMax: Double,
        currentStep: Double,
    ): BakeSliderPayload {
        var minVal = currentMin
        var maxVal = currentMax
        var stepVal = currentStep
        if (obj.has("min")) {
            val m = obj.optDouble("min", minVal)
            if (m.isFinite()) minVal = m
        }
        if (obj.has("max")) {
            val m = obj.optDouble("max", maxVal)
            if (m.isFinite()) maxVal = m
        }
        if (obj.has("step")) {
            val st = obj.optDouble("step", 0.0)
            stepVal = if (st.isFinite() && st > 0.0) st else 0.0
        }
        var valueOut: Double? = null
        if (obj.has("value")) {
            val v = obj.optDouble("value", Double.NaN)
            if (v.isFinite()) {
                if (v > maxVal) maxVal = v
                if (v < minVal) minVal = v
                valueOut = v
            }
        }
        return BakeSliderPayload(minVal, maxVal, stepVal, valueOut)
    }

    fun computeCheckboxScale(boxW: Int, boxH: Int, naturalW: Int, naturalH: Int): Float {
        if (naturalW > boxW || naturalH > boxH) {
            return min(boxW.toFloat() / naturalW.toFloat(), boxH.toFloat() / naturalH.toFloat()).coerceIn(0.25f, 1f)
        }
        return 1f
    }

    /**
     * Plans a user activation on a checkable/toggleable control (`KIND_CHECKBOX`, `KIND_RADIO`,
     * or `KIND_TOGGLE`) following HTML activation semantics: disabled or non-checkable controls
     * produce `null`; radios always transition toward `true` (so an already-checked radio reports
     * `stateChanged = false` and emits `click` without `input`/`change`).
     */
    fun planCheckableActivation(
        kind: Int,
        wasChecked: Boolean,
        disabled: Boolean,
    ): BakeCheckableActivationPlan? {
        if (disabled) return null
        return when (kind) {
            BakeControlView.KIND_CHECKBOX, BakeControlView.KIND_TOGGLE -> {
                val next = !wasChecked
                BakeCheckableActivationPlan(wasChecked = wasChecked, nextChecked = next, stateChanged = true)
            }
            BakeControlView.KIND_RADIO -> BakeCheckableActivationPlan(
                wasChecked = wasChecked,
                nextChecked = true,
                stateChanged = !wasChecked,
            )
            else -> null
        }
    }
}

internal data class BakeHeaderConfig(
    val hidden: Boolean,
    val transparent: Boolean,
    val bgArgb: Int,
    val titleColorArgb: Int,
    val subtitleColorArgb: Int,
    val tintColorStr: String?,
    val tintColorArgb: Int,
    val titleText: String,
    val subtitleText: String?,
    val largeTitle: Boolean,
    val shadowVisible: Boolean,
    val desiredHeightPx: Int,
    val leftItems: JSONArray?,
    val rightItems: JSONArray?,
)

internal data class BakeTabBarItemConfig(
    val index: Int,
    val id: String,
    val active: Boolean,
    val iconColorArgb: Int,
    val labelColorArgb: Int,
    val itemJson: JSONObject,
)

internal data class BakeTabBarConfig(
    val hidden: Boolean,
    val bgArgb: Int,
    val indicatorArgb: Int,
    val labeled: Boolean,
    val firstTabId: String?,
    val items: List<BakeTabBarItemConfig>,
)

/**
 * Pure navigation chrome configuration parsers for `BakeHeaderView` and `BakeTabBarView`.
 */
internal object BakeChromeLogic {
    fun parseHeaderConfig(
        json: String,
        dark: Boolean,
        density: Float,
        colorParser: (String?) -> Int?,
    ): BakeHeaderConfig? {
        if (!json.startsWith("{")) return null
        val obj = try {
            JSONObject(json)
        } catch (_: Throwable) {
            return null
        }
        val hidden = obj.optBoolean("hidden", false)
        val transparent = obj.optBoolean("transparent", false)
        val bg = if (transparent) {
            0
        } else {
            colorParser(obj.optString("backgroundColor", ""))
                ?: if (dark) 0xFF211F26.toInt() else 0xFFFEF7FF.toInt()
        }
        val titleColor = colorParser(obj.optString("titleColor", ""))
            ?: if (dark) 0xFFE6E0E9.toInt() else 0xFF1D1B20.toInt()
        val subtitleColor = (180 shl 24) or (titleColor and 0x00FFFFFF)
        val tintStr = obj.optString("tintColor", "").takeIf { it.isNotEmpty() && it != "null" }
        val tintColor = colorParser(tintStr) ?: titleColor
        val titleText = obj.optString("title", "")
        val subtitleRaw = obj.optString("subtitle", "")
        val subtitleText = if (subtitleRaw.isNotEmpty() && subtitleRaw != "null") subtitleRaw else null
        val largeTitle = obj.optBoolean("largeTitle", false)
        val shadowVisible = obj.optBoolean("shadowVisible", true)
        val leftItems = obj.optJSONArray("leftItems")
        val rightItems = obj.optJSONArray("rightItems")
        val desiredHeightPx = if (hidden) 0 else ((if (largeTitle) 64 else 56) * density).roundToInt()

        return BakeHeaderConfig(
            hidden = hidden,
            transparent = transparent,
            bgArgb = bg,
            titleColorArgb = titleColor,
            subtitleColorArgb = subtitleColor,
            tintColorStr = tintStr,
            tintColorArgb = tintColor,
            titleText = titleText,
            subtitleText = subtitleText,
            largeTitle = largeTitle,
            shadowVisible = shadowVisible,
            desiredHeightPx = desiredHeightPx,
            leftItems = leftItems,
            rightItems = rightItems,
        )
    }

    fun parseTabBarConfig(
        json: String,
        dark: Boolean,
        colorParser: (String?) -> Int?,
    ): BakeTabBarConfig? {
        if (!json.startsWith("{")) return null
        val obj = try {
            JSONObject(json)
        } catch (_: Throwable) {
            return null
        }
        val hidden = obj.optBoolean("hidden", false)
        val itemsArr = obj.optJSONArray("items") ?: JSONArray()
        val selectedId = obj.optString("selected")
        val labeled = obj.optBoolean("labeled", true)
        val tint = colorParser(obj.optString("tintColor"))
        val idle = colorParser(obj.optString("inactiveTintColor"))
            ?: if (dark) 0xffcac4d0.toInt() else 0xff49454f.toInt()
        val indicator = tint?.let { (it and 0x00ffffff) or 0x33000000 }
            ?: if (dark) 0xff4a4458.toInt() else 0xffe8def8.toInt()
        val bg = colorParser(obj.optString("backgroundColor"))
            ?: if (dark) 0xff211f26.toInt() else 0xfff3edf7.toInt()
        val firstTabId = if (itemsArr.length() > 0) itemsArr.getJSONObject(0).optString("id", "0") else null
        val activeIconDefault = if (dark) 0xffe8def8.toInt() else 0xff1d192b.toInt()
        val activeLabelDefault = if (dark) 0xffe6e0e9.toInt() else 0xff1d1b20.toInt()
        val items = ArrayList<BakeTabBarItemConfig>(itemsArr.length())
        for (i in 0 until itemsArr.length()) {
            val item = itemsArr.getJSONObject(i)
            val id = item.optString("id", "$i")
            val active = id == selectedId
            items.add(
                BakeTabBarItemConfig(
                    index = i,
                    id = id,
                    active = active,
                    iconColorArgb = if (!active) idle else tint ?: activeIconDefault,
                    labelColorArgb = if (!active) idle else tint ?: activeLabelDefault,
                    itemJson = item,
                )
            )
        }
        return BakeTabBarConfig(
            hidden = hidden,
            bgArgb = bg,
            indicatorArgb = indicator,
            labeled = labeled,
            firstTabId = firstTabId,
            items = items,
        )
    }
}

internal data class BakeVideoPayload(
    val src: String,
    val poster: String,
    val muted: Boolean,
    val loop: Boolean,
    val autoplay: Boolean,
    val hasVolume: Boolean,
    val volume: Float,
    val controls: Boolean,
)

/**
 * Pure payload parsing, volume clamping, media-event construction, and asset-path resolution
 * for `BakeVideoView`.
 */
internal object BakeVideoLogic {
    fun parseVideoPayload(json: String): BakeVideoPayload? {
        if (!json.startsWith("{")) return null
        val obj = try {
            JSONObject(json)
        } catch (_: Throwable) {
            return null
        }
        var hasValidVolume = false
        var volume = 1f
        if (obj.has("volume")) {
            val v = obj.optDouble("volume", 1.0)
            if (v.isFinite()) {
                volume = v.toFloat().coerceIn(0f, 1f)
                hasValidVolume = true
            }
        }
        return BakeVideoPayload(
            src = obj.optString("src", ""),
            poster = obj.optString("poster", ""),
            muted = obj.optBoolean("muted", false),
            loop = obj.optBoolean("loop", false),
            autoplay = obj.optBoolean("autoplay", false),
            hasVolume = hasValidVolume,
            volume = volume,
            controls = obj.optBoolean("controls", true),
        )
    }

    fun resolveEffectiveVolume(muted: Boolean, volume: Float): Float =
        if (muted) 0f else volume.coerceIn(0f, 1f)

    fun buildMediaEventDetail(
        type: String,
        currentPositionMs: Int,
        durationMs: Int,
        lastDurationSec: Double,
        isPrepared: Boolean,
        isPlaying: Boolean,
        isEnded: Boolean,
        videoWidth: Int,
        videoHeight: Int,
        errorMsg: String? = null,
    ): LinkedHashMap<String, Any?> {
        val curSec = if (isPrepared) currentPositionMs.coerceAtLeast(0) / 1000.0 else 0.0
        val durSec = if (isPrepared && durationMs > 0) durationMs / 1000.0 else lastDurationSec
        val isPaused = when (type) {
            "play" -> false
            "pause", "ended" -> true
            else -> !isPlaying
        }
        val detail = linkedMapOf<String, Any?>(
            "currentTime" to curSec,
            "duration" to if (durSec > 0.0 && durSec.isFinite()) durSec else null,
            "paused" to isPaused,
            "ended" to isEnded,
            "videoWidth" to videoWidth.toDouble(),
            "videoHeight" to videoHeight.toDouble(),
        )
        if (errorMsg != null) {
            detail["error"] = errorMsg
        }
        return detail
    }

    fun isDirectVideoUri(src: String): Boolean =
        src.startsWith("http://") ||
            src.startsWith("https://") ||
            src.startsWith("content://") ||
            src.startsWith("file://")

    fun videoAssetCandidates(relPath: String, bundleAssetPrefix: String?): List<String> {
        val prefix = bundleAssetPrefix?.trimEnd('/')
        return listOfNotNull(
            prefix?.let { "$it/assets/$relPath" },
            prefix?.let { "$it/$relPath" },
            "assets/$relPath",
            relPath,
        )
    }
}
