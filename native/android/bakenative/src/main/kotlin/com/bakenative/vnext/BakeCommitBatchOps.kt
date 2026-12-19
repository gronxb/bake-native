package com.bakenative.vnext

// bake-host-android/src/vnext/batch.rs. Preserve unsigned words as Int/Long bit patterns.
internal const val OP_CREATE_VIEW = 1
internal const val OP_RELEASE_VIEW = 2
internal const val OP_INSERT_CHILD = 3
internal const val OP_REMOVE_CHILD = 4
internal const val OP_SET_FRAME = 5
internal const val OP_SET_VISUAL = 6
internal const val OP_SET_TRANSFORM = 7
internal const val OP_SET_TEXT = 8
internal const val OP_SET_IMAGE = 9
internal const val OP_SET_CONTROL = 10
internal const val OP_SET_CUSTOM = 11
internal const val OP_SET_STICKY = 12
internal const val OP_SET_SCROLL_TO = 13
internal const val OP_SET_LIST_CONFIG = 14
internal const val OP_LIST_SCROLL_TO = 15
internal const val OP_SET_HANDLERS = 16
internal const val OP_SET_A11Y = 17
internal const val OP_SET_FOCUS = 18

// Ordinals are the bake-host discriminants. Android's view factory uses separate IDs.
internal enum class HostNodeKind {
    View, Text, Image, ScrollView, List, TextInput, Switch, Slider,
    ActivityIndicator, Modal, Svg, WebView, Custom, Root,
}

internal enum class ControlKind { None, TextInput, Switch, Slider, ActivityIndicator, Modal }

internal data class FloatQuad(val first: Float, val second: Float, val third: Float, val fourth: Float)
internal data class ColorQuad(val first: Int, val second: Int, val third: Int, val fourth: Int)

internal data class DecodedShadow(
    val colorArgb: Int,
    val offsetX: Float,
    val offsetY: Float,
    val radius: Float,
    val opacity: Float,
    val elevation: Float,
)

internal data class DecodedGradient(
    val angleDeg: Float,
    val stopCount: Int,
    val colors: ColorQuad,
    val stops: FloatQuad,
)

internal data class DecodedVisual(
    val bgArgb: Int,
    val radius: FloatQuad,
    val borderCurve: Int,
    val borderWidth: Float,
    val borderWidths: FloatQuad,
    val borderArgb: Int,
    val borderColors: ColorQuad,
    val borderStyle: Int,
    val opacity: Float,
    val shadow: DecodedShadow,
    val gradient: DecodedGradient,
    val overflowClip: Boolean,
    val zIndex: Int,
    val filterBlur: Float,
    val backdropBlur: Float,
    val backgroundClip: Int,
)

internal data class DecodedTransform2D(
    val a: Float, val b: Float, val c: Float, val d: Float, val tx: Float, val ty: Float,
)

internal data class DecodedTextRun(
    val text: String,
    val fontFamily: String,
    val argb: Int,
    val weight: Int,
    val italic: Int,
    val textDecoration: Int,
    val fontSize: Float,
    val letterSpacing: Float,
    val lineHeight: Float,
)

internal data class DecodedTextRuns(
    val maxLines: Int,
    val textAlign: Int,
    val textOverflow: Int,
    val direction: Int,
    val textTransform: Int,
    val insets: FloatQuad,
    val runs: List<DecodedTextRun>,
)

internal data class DecodedImage(
    val objectFit: Int,
    val src: String,
    val posXPct: Float,
    val posXPx: Float,
    val posYPct: Float,
    val posYPx: Float,
    val insets: FloatQuad,
)

// Rust uses u8 for the control fields and list orientation, distinct from bool operands.
internal data class DecodedControlPatch(
    val kind: ControlKind,
    val value: String,
    val placeholder: String,
    val placeholderArgb: Int,
    val checked: Int,
    val disabled: Int,
    val readOnly: Int,
    val secure: Int,
    val multiline: Int,
    val numericValue: Double,
    val min: Double,
    val max: Double,
    val step: Double,
)

internal data class DecodedCustomPayload(
    val customTypeId: Int,
    val accentArgb: Int,
    val utf8: String,
    val floats: List<Float>,
)

internal data class DecodedStickyConstraint(
    val edgeMask: Int,
    val insetTop: Float, val insetRight: Float, val insetBottom: Float, val insetLeft: Float,
    val flowX: Float, val flowY: Float, val flowW: Float, val flowH: Float,
    val limitX: Float, val limitY: Float, val limitW: Float, val limitH: Float,
)

internal data class DecodedListConfig(
    val itemCount: Int,
    val horizontal: Int,
    val flags: Int,
    val itemHeight: Float,
)

internal data class DecodedA11y(
    val role: Int,
    val headingLevel: Int,
    val flags: Int,
    val label: String,
    val value: String,
    val testId: String,
    val hint: String,
)
