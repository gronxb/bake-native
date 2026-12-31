package com.bakenative.batch

import com.bakenative.FONT_SYNTHESIS_ALL

// Ordinals are the bake-host discriminants. Android's view factory uses separate IDs.
internal enum class HostNodeKind {
    View, Text, Image, ScrollView, List, TextInput, Switch, Slider,
    ActivityIndicator, Modal, Svg, WebView, Custom, Root,
}

internal enum class ControlKind { None, TextInput, Switch, Slider, ActivityIndicator, Modal }

// Reused by the decoder. Sinks that retain a payload must snapshot it during dispatch.
internal data class FloatQuad(var first: Float = 0f, var second: Float = 0f, var third: Float = 0f, var fourth: Float = 0f)
internal data class ColorQuad(var first: Int = 0, var second: Int = 0, var third: Int = 0, var fourth: Int = 0)

internal data class DecodedShadow(
    var colorArgb: Int = 0,
    var offsetX: Float = 0f,
    var offsetY: Float = 0f,
    var radius: Float = 0f,
    var opacity: Float = 0f,
    var elevation: Float = 0f,
)

internal data class DecodedGradient(
    var angleDeg: Float = 0f,
    var stopCount: Int = 0,
    val colors: ColorQuad = ColorQuad(),
    val stops: FloatQuad = FloatQuad(),
)

internal data class DecodedPaint(
    var bgArgb: Int = 0,
    val radius: FloatQuad = FloatQuad(),
    var borderCurve: Int = 0,
    var borderWidth: Float = 0f,
    val borderWidths: FloatQuad = FloatQuad(),
    var borderArgb: Int = 0,
    val borderColors: ColorQuad = ColorQuad(),
    var borderStyle: Int = 0,
    var opacity: Float = 0f,
    val shadow: DecodedShadow = DecodedShadow(),
    val gradient: DecodedGradient = DecodedGradient(),
    var overflowClip: Boolean = false,
    var backgroundClip: Int = 0,
    var split: Boolean = false,
    var activeSide: Int = 0,
    var unequal: Boolean = false,
    val contour: FloatArray = FloatArray(8),
    /** `BORDER_JOINS` of the view's own border. */
    val joins: FloatArray = FloatArray(8),
    val stroke: FloatQuad = FloatQuad(),
    var dash: Float = 0f,
    var gap: Float = 0f,
    val radiusY: FloatQuad = FloatQuad(),
    var flat: Boolean = false,
    var propertiesOnly: Boolean = false,
    val endpoints: FloatQuad = FloatQuad(),
    var slot: Int = 0,
    var slotId: Long = 0,
    val box: FloatQuad = FloatQuad(),
    val inlineBoxes: ArrayList<com.bakenative.BakeInlineBoxPaint> = ArrayList(),
    val inlineFragments: ArrayList<com.bakenative.BakeInlineTextFragment> = ArrayList(),
)

internal data class DecodedTransform2D(
    var a: Float = 0f, var b: Float = 0f, var c: Float = 0f, var d: Float = 0f, var tx: Float = 0f, var ty: Float = 0f,
)

internal data class DecodedTextRun(
    var text: String = "",
    var fontFamily: String = "",
    var argb: Int = 0,
    var weight: Int = 0,
    var italic: Int = 0,
    var textDecoration: Int = 0,
    var fontSize: Float = 0f,
    var letterSpacing: Float = 0f,
    var lineHeight: Float = 0f,
    var synthesis: Int = FONT_SYNTHESIS_ALL,
    /** Its letters join those of the run before, in one font: the core measured both as one text. */
    var joinsPrevious: Boolean = false,
)

internal data class DecodedTextRuns(
    var maxLines: Int = 0,
    var textAlign: Int = 0,
    var textOverflow: Int = 0,
    var direction: Int = 0,
    var textTransform: Int = 0,
    val insets: FloatQuad = FloatQuad(),
    val runs: List<DecodedTextRun>,
    /** The core made the box for unbroken lines: only the text's own line breaks end them. */
    var unbroken: Boolean = false,
)

internal data class DecodedImage(
    var objectFit: Int = 0,
    var src: String = "",
    var posXPct: Float = 0f,
    var posXPx: Float = 0f,
    var posYPct: Float = 0f,
    var posYPx: Float = 0f,
    val insets: FloatQuad = FloatQuad(),
)

// Rust uses u8 for the control fields and list orientation, distinct from bool operands.
internal data class DecodedControlPatch(
    var kind: ControlKind = ControlKind.None,
    var value: String = "",
    var placeholder: String = "",
    var placeholderArgb: Int = 0,
    var checked: Int = 0,
    var disabled: Int = 0,
    var readOnly: Int = 0,
    var secure: Int = 0,
    var multiline: Int = 0,
    var numericValue: Double = 0.0,
    var min: Double = 0.0,
    var max: Double = 0.0,
    var step: Double = 0.0,
)

internal data class DecodedStickyConstraint(
    var edgeMask: Int = 0,
    var insetTop: Float = 0f, var insetRight: Float = 0f, var insetBottom: Float = 0f, var insetLeft: Float = 0f,
    var flowX: Float = 0f, var flowY: Float = 0f, var flowW: Float = 0f, var flowH: Float = 0f,
    var limitX: Float = 0f, var limitY: Float = 0f, var limitW: Float = 0f, var limitH: Float = 0f,
)

internal data class DecodedListConfig(
    var itemCount: Int = 0,
    var horizontal: Int = 0,
    var flags: Int = 0,
    var itemHeight: Float = 0f,
    var columnGap: Float = 0f,
    var rowGap: Float = 0f,
)

internal data class DecodedA11y(
    var role: Int = 0,
    var headingLevel: Int = 0,
    var flags: Int = 0,
    var label: String = "",
    var value: String = "",
    var testId: String = "",
    var hint: String = "",
)
