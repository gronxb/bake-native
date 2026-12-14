package com.bakenative

import kotlin.math.roundToLong

/**
 * Pure RNS v5 stack animation model and timeline primitives.
 *
 * Mirrors `software-mansion/react-native-screens` v5 (`core/containers/stack/animation/model` &
 * `timeline`) with zero Android view dependencies so every curve, length, timing, and option
 * parser is unit-testable in isolation.
 */
internal enum class ScreenEasingName(
    internal val stringName: String?,
) {
    LINEAR("linear"),
    EASE_IN("easeIn"),
    EASE_OUT("easeOut"),
    EASE_IN_OUT("easeInOut"),
    STANDARD("standard"),
    STANDARD_ACCELERATE("standardAccelerate"),
    STANDARD_DECELERATE("standardDecelerate"),
    EMPHASIZED("emphasized"),
    EMPHASIZED_ACCELERATE("emphasizedAccelerate"),
    EMPHASIZED_DECELERATE("emphasizedDecelerate"),
    ACCELERATE_DECELERATE(null),
    ACCELERATE_QUINT(null),
    DECELERATE_QUINT(null),
    ;

    companion object {
        internal fun fromString(value: String): ScreenEasingName? =
            entries.firstOrNull { it.stringName == value }
    }
}

internal sealed interface ScreenEasing {
    data class Named(val name: ScreenEasingName) : ScreenEasing

    data class Bezier(
        val x1: Float,
        val y1: Float,
        val x2: Float,
        val y2: Float,
    ) : ScreenEasing {
        init {
            require(x1 in 0f..1f && x2 in 0f..1f) { "Bezier easing needs x1 and x2 in [0, 1]." }
            require(y1.isFinite() && y2.isFinite()) { "Bezier easing needs finite control points." }
        }
    }
}

internal sealed interface ScreenLength {
    data class Dp(val value: Float) : ScreenLength

    data class Percent(val fraction: Float) : ScreenLength

    fun negated(): ScreenLength =
        when (this) {
            is Dp -> Dp(-value)
            is Percent -> Percent(-fraction)
        }

    companion object {
        internal val ZERO: ScreenLength = Percent(0f)
    }
}

internal enum class ScreenPresetOption(val key: String) {
    DURATION("duration"),
    EASING("easing"),
    DISTANCE("distance"),
}

internal enum class ScreenPresetName(val stringName: String) {
    DEFAULT("default"),
    NONE("none"),
    FADE("fade"),
    SLIDE_FROM_RIGHT("slideFromRight"),
    SLIDE_FROM_LEFT("slideFromLeft"),
    SLIDE_FROM_BOTTOM("slideFromBottom"),
    SLIDE_FROM_TOP("slideFromTop"),
    FADE_FROM_BOTTOM("fadeFromBottom"),
    FADE_FROM_TOP("fadeFromTop"),
    IOS_FROM_RIGHT("iosFromRight"),
    IOS_FROM_LEFT("iosFromLeft"),
    ;

    internal val allowedOptions: Set<ScreenPresetOption>
        get() =
            when (this) {
                DEFAULT, NONE -> emptySet()
                FADE,
                IOS_FROM_RIGHT,
                IOS_FROM_LEFT,
                SLIDE_FROM_RIGHT,
                SLIDE_FROM_LEFT,
                SLIDE_FROM_BOTTOM,
                SLIDE_FROM_TOP,
                -> TIMING_OPTIONS
                FADE_FROM_BOTTOM, FADE_FROM_TOP -> TIMING_AND_DISTANCE_OPTIONS
            }

    companion object {
        private val TIMING_OPTIONS = setOf(ScreenPresetOption.DURATION, ScreenPresetOption.EASING)
        private val TIMING_AND_DISTANCE_OPTIONS = TIMING_OPTIONS + ScreenPresetOption.DISTANCE

        internal fun fromString(value: String): ScreenPresetName? =
            entries.firstOrNull { it.stringName == value }
    }
}

internal data class ScreenPresetOptions(
    val durationMs: Long? = null,
    val easing: ScreenEasing? = null,
    val distance: ScreenLength? = null,
) {
    companion object {
        internal val NONE = ScreenPresetOptions()
    }
}

internal enum class ScreenAxis {
    X,
    Y,
    LOGICAL_X,
}

internal enum class ScreenZOrder {
    UNDER,
    OVER,
}

internal enum class ScreenViewProperty {
    OPACITY,
    SCALE,
}

internal enum class ScreenEdge {
    LEFT,
    RIGHT,
    TOP,
    BOTTOM,
    START,
    END,
    ;

    internal fun opposite(): ScreenEdge =
        when (this) {
            LEFT -> RIGHT
            RIGHT -> LEFT
            TOP -> BOTTOM
            BOTTOM -> TOP
            START -> END
            END -> START
        }
}

internal data class ScreenTiming(
    val startMs: Long,
    val durationMs: Long,
    val easing: ScreenEasing,
) {
    init {
        require(startMs >= 0L && durationMs >= 0L) { "Track timing cannot be negative." }
    }

    internal val endMs: Long get() = startMs + durationMs

    internal fun scaled(factor: Float): ScreenTiming =
        copy(
            startMs = (startMs * factor).roundToLong(),
            durationMs = (durationMs * factor).roundToLong(),
        )

    internal fun withEasing(easing: ScreenEasing): ScreenTiming = copy(easing = easing)

    internal fun progressAt(timeMs: Float): Float =
        if (durationMs == 0L) {
            if (timeMs < startMs) 0f else 1f
        } else {
            ((timeMs - startMs) / durationMs).coerceIn(0f, 1f)
        }
}

internal sealed interface ScreenTrack {
    val timing: ScreenTiming

    fun withTiming(timing: ScreenTiming): ScreenTrack

    data class Translate(
        val axis: ScreenAxis,
        val from: ScreenLength,
        val to: ScreenLength,
        override val timing: ScreenTiming,
    ) : ScreenTrack {
        override fun withTiming(timing: ScreenTiming): ScreenTrack = copy(timing = timing)
    }

    data class Property(
        val property: ScreenViewProperty,
        val from: Float,
        val to: Float,
        override val timing: ScreenTiming,
    ) : ScreenTrack {
        override fun withTiming(timing: ScreenTiming): ScreenTrack = copy(timing = timing)
    }

    data class Dim(
        val color: Int,
        val from: Float,
        val to: Float,
        override val timing: ScreenTiming,
    ) : ScreenTrack {
        override fun withTiming(timing: ScreenTiming): ScreenTrack = copy(timing = timing)
    }
}

internal class ScreenTimeline private constructor(
    internal val tracks: List<ScreenTrack>,
    internal val durationMs: Long,
) {
    internal fun withEasing(easing: ScreenEasing): ScreenTimeline =
        ScreenTimeline(tracks.map { it.withTiming(it.timing.withEasing(easing)) }, durationMs)

    override fun toString(): String = "ScreenTimeline(${durationMs}ms, ${tracks.size} tracks)"

    companion object {
        internal fun static(durationMs: Long): ScreenTimeline = ScreenTimeline(emptyList(), durationMs)

        internal fun spanning(
            tracks: List<ScreenTrack>,
            durationMs: Long,
        ): ScreenTimeline {
            require(tracks.all { it.timing.endMs <= durationMs }) {
                "A track cannot end after its screen timeline."
            }
            return ScreenTimeline(tracks, durationMs)
        }
    }
}

internal data class ScreenTransitionTimeline(
    val enter: ScreenTimeline,
    val exit: ScreenTimeline,
    val exitZOrder: ScreenZOrder,
) {
    internal val durationMs: Long get() = maxOf(enter.durationMs, exit.durationMs)

    init {
        require(durationMs > 0L) { "A transition must have a positive duration." }
    }

    internal fun scaled(factor: Float): ScreenTransitionTimeline =
        if (enter.tracks.isEmpty() && exit.tracks.isEmpty()) {
            static((durationMs * factor).roundToLong().coerceAtLeast(1L), exitZOrder)
        } else {
            of(
                enter.tracks.map { it.withTiming(it.timing.scaled(factor)) },
                exit.tracks.map { it.withTiming(it.timing.scaled(factor)) },
                exitZOrder,
            )
        }

    internal fun withEasing(easing: ScreenEasing): ScreenTransitionTimeline =
        copy(enter = enter.withEasing(easing), exit = exit.withEasing(easing))

    companion object {
        internal fun of(
            enterTracks: List<ScreenTrack>,
            exitTracks: List<ScreenTrack>,
            exitZOrder: ScreenZOrder,
        ): ScreenTransitionTimeline {
            val durationMs = ((enterTracks + exitTracks).maxOfOrNull { it.timing.endMs } ?: 0L).coerceAtLeast(1L)
            return ScreenTransitionTimeline(
                enter = ScreenTimeline.spanning(enterTracks, durationMs),
                exit = ScreenTimeline.spanning(exitTracks, durationMs),
                exitZOrder = exitZOrder,
            )
        }

        internal fun static(
            durationMs: Long,
            exitZOrder: ScreenZOrder,
        ): ScreenTransitionTimeline =
            ScreenTransitionTimeline(
                ScreenTimeline.static(durationMs),
                ScreenTimeline.static(durationMs),
                exitZOrder,
            )
    }
}

internal data class ScreenPresetDefinition(
    val push: ScreenTransitionTimeline,
    val pop: ScreenTransitionTimeline,
) {
    internal val referenceDurationMs: Long get() = maxOf(push.durationMs, pop.durationMs)

    internal fun retimed(durationMs: Long): ScreenPresetDefinition {
        val ref = referenceDurationMs
        if (ref <= 0L || durationMs <= 0L) return this
        val factor = durationMs.toFloat() / ref
        if (!factor.isFinite() || factor <= 0f) return this
        return ScreenPresetDefinition(push.scaled(factor), pop.scaled(factor))
    }

    internal fun withEasing(easing: ScreenEasing): ScreenPresetDefinition =
        ScreenPresetDefinition(push.withEasing(easing), pop.withEasing(easing))
}

/**
 * Parses RNS v5 preset options (`duration`, `easing`, `distance`) from a template context map.
 * Non-animation context keys (`hideTabBar`, `postpone`, `replaceAnimation`, etc.) are ignored.
 * Returns `null` if any animation option is disallowed for [preset] or malformed so callers fall
 * back to `default`, matching RNS v5.
 */
internal fun parseScreenPresetOptions(
    preset: ScreenPresetName,
    context: Map<*, *>,
): ScreenPresetOptions? {
    var durationMs: Long? = null
    var easing: ScreenEasing? = null
    var distance: ScreenLength? = null

    for (option in ScreenPresetOption.entries) {
        val raw = context[option.key] ?: continue
        if (option !in preset.allowedOptions) return null
        when (option) {
            ScreenPresetOption.DURATION -> durationMs = parseDurationMs(raw) ?: return null
            ScreenPresetOption.EASING -> easing = parseEasing(raw) ?: return null
            ScreenPresetOption.DISTANCE -> distance = parseDistance(raw) ?: return null
        }
    }
    return ScreenPresetOptions(durationMs, easing, distance)
}

private const val MAX_DURATION_MS = 600_000L

private fun parseDurationMs(raw: Any): Long? {
    val ms = (raw as? Number)?.toDouble() ?: return null
    if (!ms.isFinite() || ms <= 0.0) return null
    return ms.roundToLong().coerceIn(1L, MAX_DURATION_MS)
}

private fun parseEasing(raw: Any): ScreenEasing? =
    when (raw) {
        is String -> ScreenEasingName.fromString(raw)?.let { ScreenEasing.Named(it) }
        is List<*> -> parseBezierList(raw)
        is Array<*> -> parseBezierList(raw.asList())
        else -> null
    }

private fun parseBezierList(values: List<*>): ScreenEasing.Bezier? {
    if (values.size != 4) return null
    val nums = values.map { (it as? Number)?.toDouble() ?: return null }
    if (nums.any { !it.isFinite() }) return null
    val x1 = nums[0].toFloat()
    val y1 = nums[1].toFloat()
    val x2 = nums[2].toFloat()
    val y2 = nums[3].toFloat()
    if (!x1.isFinite() || !y1.isFinite() || !x2.isFinite() || !y2.isFinite()) return null
    if (x1 !in 0f..1f || x2 !in 0f..1f) return null
    return ScreenEasing.Bezier(x1, y1, x2, y2)
}

private fun parseDistance(raw: Any): ScreenLength? =
    when (raw) {
        is Number -> {
            val dp = raw.toDouble().toFloat()
            if (dp.isFinite() && dp > 0f) ScreenLength.Dp(dp) else null
        }
        is String -> {
            if (!raw.endsWith("%")) {
                null
            } else {
                val pct = raw.removeSuffix("%").toDoubleOrNull()
                val fraction = if (pct != null && pct.isFinite() && pct > 0.0) (pct / 100.0).toFloat() else Float.NaN
                if (fraction.isFinite() && fraction > 0f) ScreenLength.Percent(fraction) else null
            }
        }
        else -> null
    }
