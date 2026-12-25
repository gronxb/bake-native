package com.bakenative

/**
 * The number options that Hermes sends as an ICU number skeleton (`initializeSkeleton` in PlatformIntlBake.cpp).
 * [read] refuses a token it does not know: an option that is left out shows a wrong number.
 */
internal class NumberOptions private constructor() {
    enum class Width { SHORT, NARROW, ISO_CODE, FULL_NAME }
    enum class Notation { STANDARD, SCIENTIFIC, ENGINEERING, COMPACT_SHORT, COMPACT_LONG }
    enum class Sign { AUTO, NEVER, ALWAYS, EXCEPT_ZERO }

    var currency: String? = null
        private set
    var percent = false
        private set
    /** `type-subtype`, such as `length-kilometer`. */
    var unit: String? = null
        private set
    var perUnit: String? = null
        private set
    var width = Width.SHORT
        private set
    var notation = Notation.STANDARD
        private set
    var sign = Sign.AUTO
        private set
    var accounting = false
        private set
    var grouping = true
        private set
    var minimumIntegerDigits = 1
        private set
    /** The fraction digits, or the significant digits when [significant]. -1: the notation's own rounding. */
    var minimumDigits = -1
        private set
    var maximumDigits = -1
        private set
    var significant = false
        private set

    val compact get() = notation == Notation.COMPACT_SHORT || notation == Notation.COMPACT_LONG

    private fun token(t: String) {
        val value = t.substringAfter('/')
        when {
            t.startsWith("currency/") -> currency = value
            t.startsWith("measure-unit/") -> unit = value
            t.startsWith("per-measure-unit/") -> perUnit = value
            t.startsWith("integer-width/+") -> minimumIntegerDigits = value.length - 1
            t.startsWith(".") -> digits(t, '0', t.length - 1)
            t.startsWith("@") -> {
                significant = true
                digits(t, '@', t.length)
            }
            else -> when (t) {
                "percent" -> percent = true
                "unit-width-short" -> width = Width.SHORT
                "unit-width-narrow" -> width = Width.NARROW
                "unit-width-iso-code" -> width = Width.ISO_CODE
                "unit-width-full-name" -> width = Width.FULL_NAME
                "scientific" -> notation = Notation.SCIENTIFIC
                "engineering" -> notation = Notation.ENGINEERING
                "compact-short" -> notation = Notation.COMPACT_SHORT
                "compact-long" -> notation = Notation.COMPACT_LONG
                "sign-never" -> sign = Sign.NEVER
                "sign-always" -> sign = Sign.ALWAYS
                "sign-except-zero" -> sign = Sign.EXCEPT_ZERO
                "sign-accounting" -> accounting = true
                "sign-accounting-always" -> {
                    accounting = true
                    sign = Sign.ALWAYS
                }
                "sign-accounting-except-zero" -> {
                    accounting = true
                    sign = Sign.EXCEPT_ZERO
                }
                "precision-integer" -> digits(t, '0', 0)
                "group-off" -> grouping = false
                "scale/100", "rounding-mode-half-up" -> {} // Always sent, with `percent` and with every number.
                else -> throw IllegalArgumentException("Number option $t")
            }
        }
    }

    private fun digits(t: String, required: Char, maximum: Int) {
        minimumDigits = t.count { it == required }
        maximumDigits = maximum
    }

    companion object {
        fun read(skeleton: String) = NumberOptions().apply {
            for (t in skeleton.split(' ')) if (t.isNotEmpty()) token(t)
        }
    }
}
