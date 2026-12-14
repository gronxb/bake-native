package com.bakenative

import android.graphics.Color
import android.os.Build

/**
 * Built-in RNS v5 preset definitions matching `software-mansion/react-native-screens` `main`
 * (`core/containers/stack/animation/presets`).
 */
internal object BakeScreenAnimationPresets {
    private const val NONE_DURATION_MS = 20L

    // Default (API < 33): AOSP pre-13 cross-zoom.
    private const val CROSS_ZOOM_DURATION_MS = 200L
    private const val CROSS_ZOOM_FADE_DURATION_MS = 100L
    private const val CROSS_ZOOM_PUSH_FADE_START_MS = 100L
    private const val CROSS_ZOOM_POP_FADE_START_MS = 50L
    private const val SCALE_ZOOMED_IN = 1.15f
    private const val SCALE_ZOOMED_OUT = 0.85f
    private const val OPACITY_COVERED = 0.4f

    // Default (API >= 33): Android 13 horizontal slide + linear cross-fade.
    private const val DEFAULT_SLIDE_DURATION_MS = 450L
    private const val DEFAULT_SLIDE_FADE_DURATION_MS = 83L
    private const val DEFAULT_SLIDE_PUSH_FADE_START_MS = 50L
    private const val DEFAULT_SLIDE_POP_FADE_START_MS = 35L
    private val DEFAULT_SLIDE_DISTANCE = ScreenLength.Percent(0.1f)

    // Fade & fadeFrom*.
    private const val FADE_DURATION_MS = 150L
    private const val RISE_DURATION_MS = 350L
    private const val RISE_FADE_DURATION_MS = 210L
    private const val FALL_DURATION_MS = 250L
    private const val FALL_FADE_START_MS = 100L
    private const val FALL_FADE_DURATION_MS = 150L
    private val FADE_EDGE_DEFAULT_DISTANCE: ScreenLength = ScreenLength.Percent(0.08f)

    // Slide presets (`@android:integer/config_mediumAnimTime` = 400 ms).
    private const val SLIDE_DURATION_MS = 400L
    private val DISTANCE_FULL = ScreenLength.Percent(1f)

    // iOS-style presets (`@android:integer/config_shortAnimTime` = 200 ms, 30% parallax, 0.1 dim).
    private const val IOS_DURATION_MS = 200L
    private val DISTANCE_PARALLAX = ScreenLength.Percent(0.3f)
    private const val IOS_DIM_ALPHA = 0.1f

    private val EASING_ACCELERATE_DECELERATE = ScreenEasing.Named(ScreenEasingName.ACCELERATE_DECELERATE)
    private val EASING_ACCELERATE_QUINT = ScreenEasing.Named(ScreenEasingName.ACCELERATE_QUINT)
    private val EASING_DECELERATE_QUINT = ScreenEasing.Named(ScreenEasingName.DECELERATE_QUINT)
    private val EASING_EMPHASIZED = ScreenEasing.Named(ScreenEasingName.EMPHASIZED)
    private val EASING_LINEAR = ScreenEasing.Named(ScreenEasingName.LINEAR)

    internal fun resolve(
        name: ScreenPresetName,
        context: Map<*, *>,
        sdkInt: Int = Build.VERSION.SDK_INT,
    ): ScreenPresetDefinition {
        val options = parseScreenPresetOptions(name, context) ?: return defaultPreset(sdkInt)
        return presetDefinition(name, options, sdkInt)
    }

    internal fun presetDefinition(
        name: ScreenPresetName,
        options: ScreenPresetOptions = ScreenPresetOptions.NONE,
        sdkInt: Int = Build.VERSION.SDK_INT,
    ): ScreenPresetDefinition {
        var definition = baseDefinition(name, options, sdkInt)
        options.durationMs?.let { definition = definition.retimed(it) }
        options.easing?.let { definition = definition.withEasing(it) }
        return definition
    }

    private fun baseDefinition(
        name: ScreenPresetName,
        options: ScreenPresetOptions,
        sdkInt: Int,
    ): ScreenPresetDefinition =
        when (name) {
            ScreenPresetName.DEFAULT -> defaultPreset(sdkInt)
            ScreenPresetName.NONE ->
                ScreenPresetDefinition(
                    push = ScreenTransitionTimeline.static(NONE_DURATION_MS, ScreenZOrder.UNDER),
                    pop = ScreenTransitionTimeline.static(NONE_DURATION_MS, ScreenZOrder.OVER),
                )
            ScreenPresetName.FADE -> fadePreset()
            ScreenPresetName.SLIDE_FROM_RIGHT -> slideFromPreset(ScreenEdge.RIGHT)
            ScreenPresetName.SLIDE_FROM_LEFT -> slideFromPreset(ScreenEdge.LEFT)
            ScreenPresetName.SLIDE_FROM_BOTTOM -> slideFromPreset(ScreenEdge.BOTTOM)
            ScreenPresetName.SLIDE_FROM_TOP -> slideFromPreset(ScreenEdge.TOP)
            ScreenPresetName.FADE_FROM_BOTTOM -> fadeFromPreset(ScreenEdge.BOTTOM, options.distance)
            ScreenPresetName.FADE_FROM_TOP -> fadeFromPreset(ScreenEdge.TOP, options.distance)
            ScreenPresetName.IOS_FROM_RIGHT -> iosFromPreset(ScreenEdge.RIGHT)
            ScreenPresetName.IOS_FROM_LEFT -> iosFromPreset(ScreenEdge.LEFT)
        }

    internal fun defaultPreset(sdkInt: Int = Build.VERSION.SDK_INT): ScreenPresetDefinition =
        if (sdkInt >= Build.VERSION_CODES.TIRAMISU) defaultSlide() else defaultCrossZoom()

    private fun defaultSlide() =
        ScreenPresetDefinition(
            push =
                pushTimeline(
                    enter =
                        listOf(
                            opacityTrack(
                                0f,
                                1f,
                                DEFAULT_SLIDE_FADE_DURATION_MS,
                                EASING_LINEAR,
                                startMs = DEFAULT_SLIDE_PUSH_FADE_START_MS,
                            ),
                            translationTrack(
                                ScreenEdge.END,
                                DEFAULT_SLIDE_DISTANCE,
                                isAppearing = true,
                                DEFAULT_SLIDE_DURATION_MS,
                                EASING_EMPHASIZED,
                            ),
                        ),
                    exit =
                        listOf(
                            translationTrack(
                                ScreenEdge.END,
                                DEFAULT_SLIDE_DISTANCE,
                                isAppearing = false,
                                DEFAULT_SLIDE_DURATION_MS,
                                EASING_EMPHASIZED,
                            ),
                        ),
                ),
            pop =
                popTimeline(
                    enter =
                        listOf(
                            translationTrack(
                                ScreenEdge.START,
                                DEFAULT_SLIDE_DISTANCE,
                                isAppearing = true,
                                DEFAULT_SLIDE_DURATION_MS,
                                EASING_EMPHASIZED,
                            ),
                        ),
                    exit =
                        listOf(
                            opacityTrack(
                                1f,
                                0f,
                                DEFAULT_SLIDE_FADE_DURATION_MS,
                                EASING_LINEAR,
                                startMs = DEFAULT_SLIDE_POP_FADE_START_MS,
                            ),
                            translationTrack(
                                ScreenEdge.START,
                                DEFAULT_SLIDE_DISTANCE,
                                isAppearing = false,
                                DEFAULT_SLIDE_DURATION_MS,
                                EASING_EMPHASIZED,
                            ),
                        ),
                ),
        )

    private fun defaultCrossZoom() =
        ScreenPresetDefinition(
            push =
                pushTimeline(
                    enter =
                        zoomTracks(
                            opacityFrom = 0f,
                            opacityTo = 1f,
                            opacityStartMs = CROSS_ZOOM_PUSH_FADE_START_MS,
                            scaleFrom = SCALE_ZOOMED_OUT,
                            scaleTo = 1f,
                        ),
                    exit =
                        zoomTracks(
                            opacityFrom = 1f,
                            opacityTo = OPACITY_COVERED,
                            opacityStartMs = CROSS_ZOOM_PUSH_FADE_START_MS,
                            scaleFrom = 1f,
                            scaleTo = SCALE_ZOOMED_IN,
                        ),
                ),
            pop =
                popTimeline(
                    enter =
                        zoomTracks(
                            opacityFrom = 0f,
                            opacityTo = 1f,
                            opacityStartMs = CROSS_ZOOM_POP_FADE_START_MS,
                            scaleFrom = SCALE_ZOOMED_IN,
                            scaleTo = 1f,
                        ),
                    exit =
                        zoomTracks(
                            opacityFrom = 1f,
                            opacityTo = 0f,
                            opacityStartMs = CROSS_ZOOM_POP_FADE_START_MS,
                            scaleFrom = 1f,
                            scaleTo = SCALE_ZOOMED_OUT,
                        ),
                ),
        )

    private fun zoomTracks(
        opacityFrom: Float,
        opacityTo: Float,
        opacityStartMs: Long,
        scaleFrom: Float,
        scaleTo: Float,
    ): List<ScreenTrack> =
        listOf(
            opacityTrack(opacityFrom, opacityTo, CROSS_ZOOM_FADE_DURATION_MS, EASING_ACCELERATE_DECELERATE, startMs = opacityStartMs),
            scaleTrack(scaleFrom, scaleTo, CROSS_ZOOM_DURATION_MS, EASING_ACCELERATE_DECELERATE),
        )

    private fun fadePreset(): ScreenPresetDefinition {
        val enter = listOf(opacityTrack(0f, 1f, FADE_DURATION_MS, EASING_ACCELERATE_DECELERATE))
        val exit = listOf(opacityTrack(1f, 0f, FADE_DURATION_MS, EASING_ACCELERATE_DECELERATE))
        return ScreenPresetDefinition(push = pushTimeline(enter, exit), pop = popTimeline(enter, exit))
    }

    private fun fadeFromPreset(
        edge: ScreenEdge,
        distance: ScreenLength?,
    ): ScreenPresetDefinition {
        val travel = distance ?: FADE_EDGE_DEFAULT_DISTANCE
        return ScreenPresetDefinition(
            push =
                pushTimeline(
                    enter =
                        listOf(
                            opacityTrack(0f, 1f, RISE_FADE_DURATION_MS, EASING_DECELERATE_QUINT),
                            translationTrack(edge, travel, isAppearing = true, RISE_DURATION_MS, EASING_DECELERATE_QUINT),
                        ),
                    exit = emptyList(),
                ),
            pop =
                popTimeline(
                    enter = emptyList(),
                    exit =
                        listOf(
                            opacityTrack(1f, 0f, FALL_FADE_DURATION_MS, EASING_LINEAR, startMs = FALL_FADE_START_MS),
                            translationTrack(edge.opposite(), travel, isAppearing = false, FALL_DURATION_MS, EASING_ACCELERATE_QUINT),
                        ),
                ),
        )
    }

    private fun slideFromPreset(edge: ScreenEdge): ScreenPresetDefinition =
        when (edge) {
            ScreenEdge.LEFT, ScreenEdge.RIGHT, ScreenEdge.START, ScreenEdge.END ->
                ScreenPresetDefinition(
                    push =
                        pushTimeline(
                            enter = slideTracks(edge, isAppearing = true),
                            exit = slideTracks(edge, isAppearing = false),
                        ),
                    pop =
                        popTimeline(
                            enter = slideTracks(edge.opposite(), isAppearing = true),
                            exit = slideTracks(edge.opposite(), isAppearing = false),
                        ),
                )
            ScreenEdge.TOP, ScreenEdge.BOTTOM ->
                ScreenPresetDefinition(
                    push = pushTimeline(enter = slideTracks(edge, isAppearing = true), exit = emptyList()),
                    pop = popTimeline(enter = emptyList(), exit = slideTracks(edge.opposite(), isAppearing = false)),
                )
        }

    private fun slideTracks(
        edge: ScreenEdge,
        isAppearing: Boolean,
    ): List<ScreenTrack> =
        listOf(translationTrack(edge, DISTANCE_FULL, isAppearing, SLIDE_DURATION_MS, EASING_ACCELERATE_DECELERATE))

    private fun iosFromPreset(edge: ScreenEdge) =
        ScreenPresetDefinition(
            push =
                pushTimeline(
                    enter = listOf(iosTravel(edge, DISTANCE_FULL, isAppearing = true)),
                    exit =
                        listOf(
                            iosTravel(edge, DISTANCE_PARALLAX, isAppearing = false),
                            dimTrack(0f, IOS_DIM_ALPHA, IOS_DURATION_MS, EASING_ACCELERATE_DECELERATE),
                        ),
                ),
            pop =
                popTimeline(
                    enter =
                        listOf(
                            iosTravel(edge.opposite(), DISTANCE_PARALLAX, isAppearing = true),
                            dimTrack(IOS_DIM_ALPHA, 0f, IOS_DURATION_MS, EASING_ACCELERATE_DECELERATE),
                        ),
                    exit = listOf(iosTravel(edge.opposite(), DISTANCE_FULL, isAppearing = false)),
                ),
        )

    private fun iosTravel(
        edge: ScreenEdge,
        distance: ScreenLength,
        isAppearing: Boolean,
    ) = translationTrack(edge, distance, isAppearing, IOS_DURATION_MS, EASING_ACCELERATE_DECELERATE)

    private fun pushTimeline(
        enter: List<ScreenTrack>,
        exit: List<ScreenTrack>,
    ) = ScreenTransitionTimeline.of(enter, exit, ScreenZOrder.UNDER)

    private fun popTimeline(
        enter: List<ScreenTrack>,
        exit: List<ScreenTrack>,
    ) = ScreenTransitionTimeline.of(enter, exit, ScreenZOrder.OVER)

    private fun translationTrack(
        edge: ScreenEdge,
        distance: ScreenLength,
        isAppearing: Boolean,
        durationMs: Long,
        easing: ScreenEasing,
        startMs: Long = 0L,
    ): ScreenTrack.Translate {
        val axis =
            when (edge) {
                ScreenEdge.LEFT, ScreenEdge.RIGHT -> ScreenAxis.X
                ScreenEdge.TOP, ScreenEdge.BOTTOM -> ScreenAxis.Y
                ScreenEdge.START, ScreenEdge.END -> ScreenAxis.LOGICAL_X
            }
        val towardEdge =
            when (edge) {
                ScreenEdge.RIGHT, ScreenEdge.BOTTOM, ScreenEdge.END -> distance
                ScreenEdge.LEFT, ScreenEdge.TOP, ScreenEdge.START -> distance.negated()
            }
        val (from, to) =
            if (isAppearing) {
                towardEdge to ScreenLength.ZERO
            } else {
                ScreenLength.ZERO to towardEdge.negated()
            }
        return ScreenTrack.Translate(axis, from, to, ScreenTiming(startMs, durationMs, easing))
    }

    private fun opacityTrack(
        from: Float,
        to: Float,
        durationMs: Long,
        easing: ScreenEasing,
        startMs: Long = 0L,
    ) = ScreenTrack.Property(ScreenViewProperty.OPACITY, from, to, ScreenTiming(startMs, durationMs, easing))

    private fun scaleTrack(
        from: Float,
        to: Float,
        durationMs: Long,
        easing: ScreenEasing,
        startMs: Long = 0L,
    ) = ScreenTrack.Property(ScreenViewProperty.SCALE, from, to, ScreenTiming(startMs, durationMs, easing))

    private fun dimTrack(
        from: Float,
        to: Float,
        durationMs: Long,
        easing: ScreenEasing,
        startMs: Long = 0L,
        color: Int = Color.BLACK,
    ) = ScreenTrack.Dim(color, from, to, ScreenTiming(startMs, durationMs, easing))
}
