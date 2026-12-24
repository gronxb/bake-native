package com.bakenative

import org.json.JSONObject
import java.util.Locale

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
            in BakeTextInputLogic.KEYCODE_0..BakeTextInputLogic.KEYCODE_9 -> {
                val d = kc - BakeTextInputLogic.KEYCODE_0
                DomKeyInfo(edit.data, "Digit$d", '0'.code + d)
            }
            in BakeTextInputLogic.KEYCODE_NUMPAD_0..BakeTextInputLogic.KEYCODE_NUMPAD_9 -> {
                val d = kc - BakeTextInputLogic.KEYCODE_NUMPAD_0
                DomKeyInfo(edit.data, "Digit$d", '0'.code + d)
            }
            in BakeTextInputLogic.KEYCODE_A..BakeTextInputLogic.KEYCODE_Z -> {
                val ch = ('A'.code + (kc - BakeTextInputLogic.KEYCODE_A)).toChar()
                DomKeyInfo(edit.data, "Key$ch", ch.code)
            }
            BakeTextInputLogic.KEYCODE_SPACE -> DomKeyInfo(" ", "Space", 32)
            else -> {
                val cp = edit.data.codePointAt(0)
                val legacy = if (cp in 'a'.code..'z'.code) cp - 32 else cp
                DomKeyInfo(edit.data, "", legacy)
            }
        }
    }
    return DomKeyInfo(edit.key, edit.code, edit.keyCode)
}

internal object BakeTextInputTraitsHelper {
    fun correctionFlags(autoCorrect: Boolean?, spellCheck: Boolean?): Int = when {
        spellCheck == false -> BakeTextInputLogic.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        autoCorrect == false && spellCheck != true -> BakeTextInputLogic.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        autoCorrect == true -> BakeTextInputLogic.TYPE_TEXT_FLAG_AUTO_CORRECT
        else -> 0
    }

    fun autofillHint(token: String?): String? = when (token) {
        "email" -> "emailAddress"
        "username" -> "username"
        "current-password", "new-password" -> "password"
        "one-time-code" -> "smsOTPCode"
        "name" -> "name"
        "tel", "tel-national" -> "phone"
        "street-address", "address-line1" -> "postalAddress"
        "postal-code" -> "postalCode"
        "cc-number" -> "creditCardNumber"
        "cc-csc" -> "creditCardSecurityCode"
        "cc-exp" -> "creditCardExpirationDate"
        "cc-exp-month" -> "creditCardExpirationMonth"
        "cc-exp-year" -> "creditCardExpirationYear"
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

internal data class BakeTextInputTraits(
    val isMultiline: Boolean = false,
    val isSecure: Boolean = false,
    val inputMode: String = "",
    val autoCapitalize: String = "sentences",
    val autoCorrect: Boolean? = null,
    val spellCheck: Boolean? = null,
    val autoComplete: String? = null,
    val enterKeyHint: String = "",
)

internal data class BakeEffectiveInputFlags(
    val rawInputType: Int,
    val showSoftInputOnFocus: Boolean,
    val imeOptions: Int,
    val autofillHint: String?,
)

internal data class BakeTextInputPayloadPatch(
    val hasPlaceholder: Boolean,
    val placeholder: String,
    val traits: BakeTextInputTraits,
    val traitsChanged: Boolean,
    val hasMaxLength: Boolean,
    val maxLength: Int,
    val hasReadOnly: Boolean,
    val readOnly: Boolean,
    val hasDisabled: Boolean,
    val disabled: Boolean,
    val hasValue: Boolean,
    val value: String,
    val hasDefaultValue: Boolean,
    val defaultValue: String,
)

internal enum class BakeInputBorderVisualMode {
    NONE,
    BOX_DRAWABLE,
    GRADIENT_DRAWABLE,
}

/**
 * Pure text-input payload parsing, IME trait/inputType calculation, soft-edit classification,
 * and border visual-mode selection.
 */
internal object BakeTextInputLogic {
    /** The scroll itself while the text from [start] to [end] fills a view of size [view] there, else the nearest. */
    fun keepScroll(scroll: Int, start: Int, end: Int, view: Int): Int =
        scroll.coerceIn(start, maxOf(start, end - view))

    /** The nearest scroll that shows [top] to [bottom] in a view of size [view]; the top of what is larger than it. */
    fun revealScroll(scroll: Int, top: Int, bottom: Int, view: Int): Int = minOf(maxOf(scroll, bottom - view), top)

    /**
     * The space that a CSS line of [lineHeight] has around text of [textHeight], above and below it; the odd pixel is
     * below, as in Chromium. Both are negative in a line that is lower than its text.
     */
    fun halfLeading(lineHeight: Int, textHeight: Int): Pair<Int, Int> {
        val space = lineHeight - textHeight
        val above = Math.floorDiv(space, 2)
        return above to space - above
    }

    // Android KeyEvent keycodes (kept pure to run under plain JUnit without android.view).
    internal const val KEYCODE_0 = 7
    internal const val KEYCODE_9 = 16
    internal const val KEYCODE_A = 29
    internal const val KEYCODE_Z = 54
    internal const val KEYCODE_SPACE = 62
    internal const val KEYCODE_NUMPAD_0 = 144
    internal const val KEYCODE_NUMPAD_9 = 153

    // Android InputType bitmask constants.
    internal const val TYPE_MASK_CLASS = 0x0000000f
    internal const val TYPE_MASK_VARIATION = 0x00000ff0
    internal const val TYPE_CLASS_TEXT = 0x00000001
    internal const val TYPE_CLASS_NUMBER = 0x00000002
    internal const val TYPE_CLASS_PHONE = 0x00000003
    internal const val TYPE_TEXT_VARIATION_URI = 0x00000010
    internal const val TYPE_TEXT_VARIATION_EMAIL_ADDRESS = 0x00000020
    internal const val TYPE_TEXT_VARIATION_PASSWORD = 0x00000080
    internal const val TYPE_NUMBER_VARIATION_PASSWORD = 0x00000010
    internal const val TYPE_NUMBER_FLAG_SIGNED = 0x00001000
    internal const val TYPE_NUMBER_FLAG_DECIMAL = 0x00002000
    internal const val TYPE_TEXT_FLAG_CAP_CHARACTERS = 0x00001000
    internal const val TYPE_TEXT_FLAG_CAP_WORDS = 0x00002000
    internal const val TYPE_TEXT_FLAG_CAP_SENTENCES = 0x00004000
    internal const val TYPE_TEXT_FLAG_AUTO_CORRECT = 0x00008000
    internal const val TYPE_TEXT_FLAG_MULTI_LINE = 0x00020000
    internal const val TYPE_TEXT_FLAG_NO_SUGGESTIONS = 0x00080000

    // Android EditorInfo IME action constants.
    internal const val IME_ACTION_UNSPECIFIED = 0x00000000
    internal const val IME_ACTION_GO = 0x00000002
    internal const val IME_ACTION_SEARCH = 0x00000003
    internal const val IME_ACTION_SEND = 0x00000004
    internal const val IME_ACTION_NEXT = 0x00000005
    internal const val IME_ACTION_DONE = 0x00000006
    internal const val IME_ACTION_PREVIOUS = 0x00000007

    fun parseOptionalBoolean(obj: JSONObject, key: String): Boolean? {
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

    fun parseTextInputPayload(json: String, current: BakeTextInputTraits): BakeTextInputPayloadPatch? {
        if (!json.startsWith("{")) return null
        val obj = try {
            JSONObject(json)
        } catch (_: Throwable) {
            return null
        }
        val hasPlaceholder = obj.has("placeholder")
        val placeholder = if (hasPlaceholder) obj.optString("placeholder", "") else ""

        val typeStr = obj.optString("type", "").lowercase(Locale.US)
        val nextSecure = if (obj.has("secureTextEntry")) {
            obj.optBoolean("secureTextEntry", false) || typeStr == "password"
        } else if (typeStr == "password") {
            true
        } else {
            current.isSecure
        }
        val nextMode = when {
            obj.has("inputMode") -> obj.optString("inputMode", "").lowercase(Locale.US)
            obj.has("keyboardType") -> obj.optString("keyboardType", "").lowercase(Locale.US)
            typeStr.isNotEmpty() -> typeStr
            else -> current.inputMode
        }
        val nextCap = if (obj.has("autoCapitalize")) {
            obj.optString("autoCapitalize", "sentences").lowercase(Locale.US)
        } else {
            current.autoCapitalize
        }
        val nextAc = if (obj.has("autoCorrect")) parseOptionalBoolean(obj, "autoCorrect") else current.autoCorrect
        val nextSc = if (obj.has("spellCheck")) parseOptionalBoolean(obj, "spellCheck") else current.spellCheck
        val nextAu = if (obj.has("autoComplete")) {
            obj.optString("autoComplete", "").trim().lowercase(Locale.US).ifEmpty { null }
        } else {
            current.autoComplete
        }
        val nextRet = if (obj.has("enterKeyHint") || obj.has("returnKeyType")) {
            obj.optString("enterKeyHint", obj.optString("returnKeyType", "")).lowercase(Locale.US)
        } else {
            current.enterKeyHint
        }
        val nextTraits = current.copy(
            isSecure = nextSecure,
            inputMode = nextMode,
            autoCapitalize = nextCap,
            autoCorrect = nextAc,
            spellCheck = nextSc,
            autoComplete = nextAu,
            enterKeyHint = nextRet,
        )
        val traitsChanged = nextTraits != current
        val hasMaxLength = obj.has("maxLength")
        val maxLength = if (hasMaxLength) obj.optInt("maxLength", -1) else -1
        val hasReadOnly = obj.has("readOnly")
        val readOnly = if (hasReadOnly) obj.optBoolean("readOnly", false) else false
        val hasDisabled = obj.has("disabled")
        val disabled = if (hasDisabled) obj.optBoolean("disabled", false) else false
        val hasValue = obj.has("value")
        val value = if (hasValue) obj.optString("value", "") else ""
        val hasDefaultValue = obj.has("defaultValue")
        val defaultValue = if (hasDefaultValue) obj.optString("defaultValue", "") else ""

        return BakeTextInputPayloadPatch(
            hasPlaceholder = hasPlaceholder,
            placeholder = placeholder,
            traits = nextTraits,
            traitsChanged = traitsChanged,
            hasMaxLength = hasMaxLength,
            maxLength = maxLength,
            hasReadOnly = hasReadOnly,
            readOnly = readOnly,
            hasDisabled = hasDisabled,
            disabled = disabled,
            hasValue = hasValue,
            value = value,
            hasDefaultValue = hasDefaultValue,
            defaultValue = defaultValue,
        )
    }

    fun computeEffectiveInputFlags(traits: BakeTextInputTraits): BakeEffectiveInputFlags {
        var type = when (traits.inputMode) {
            "email", "email-address" -> TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            "url" -> TYPE_CLASS_TEXT or TYPE_TEXT_VARIATION_URI
            "numeric", "number", "number-pad" -> TYPE_CLASS_NUMBER
            "decimal", "decimal-pad" -> TYPE_CLASS_NUMBER or TYPE_NUMBER_FLAG_DECIMAL or TYPE_NUMBER_FLAG_SIGNED
            "tel", "phone-pad" -> TYPE_CLASS_PHONE
            else -> TYPE_CLASS_TEXT
        }
        if ((type and TYPE_MASK_CLASS) == TYPE_CLASS_TEXT) {
            type = type or when (traits.autoCapitalize) {
                "none", "off" -> 0
                "words" -> TYPE_TEXT_FLAG_CAP_WORDS
                "characters" -> TYPE_TEXT_FLAG_CAP_CHARACTERS
                else -> TYPE_TEXT_FLAG_CAP_SENTENCES
            }
            type = type or BakeTextInputTraitsHelper.correctionFlags(traits.autoCorrect, traits.spellCheck)
            if (traits.isSecure) {
                type = (type and TYPE_MASK_VARIATION.inv()) or TYPE_TEXT_VARIATION_PASSWORD
            }
            if (traits.isMultiline) {
                type = type or TYPE_TEXT_FLAG_MULTI_LINE
            }
        } else if (traits.isSecure && (type and TYPE_MASK_CLASS) == TYPE_CLASS_NUMBER) {
            type = type or TYPE_NUMBER_VARIATION_PASSWORD
        }
        val ret = traits.enterKeyHint.ifEmpty {
            if (traits.inputMode == "search") "search" else if (traits.isMultiline) "enter" else "done"
        }
        val imeOptions = when (ret) {
            "go" -> IME_ACTION_GO
            "next" -> IME_ACTION_NEXT
            "previous" -> IME_ACTION_PREVIOUS
            "search" -> IME_ACTION_SEARCH
            "send" -> IME_ACTION_SEND
            "enter" -> IME_ACTION_UNSPECIFIED
            else -> IME_ACTION_DONE
        }
        return BakeEffectiveInputFlags(
            rawInputType = type,
            showSoftInputOnFocus = traits.inputMode != "none",
            imeOptions = imeOptions,
            autofillHint = BakeTextInputTraitsHelper.autofillHint(traits.autoComplete),
        )
    }

    fun classifyCommitText(data: String, isMultiline: Boolean): SoftTextEdit.Kind = when {
        data != "\n" -> SoftTextEdit.Kind.INSERT_TEXT
        isMultiline -> SoftTextEdit.Kind.LINE_BREAK
        else -> SoftTextEdit.Kind.SUBMIT
    }

    fun inputEventMapping(edit: SoftTextEdit): Pair<String, String?> = when (edit.kind) {
        SoftTextEdit.Kind.INSERT_TEXT -> "insertText" to edit.data
        SoftTextEdit.Kind.DELETE_BACKWARD -> "deleteContentBackward" to null
        SoftTextEdit.Kind.LINE_BREAK -> "insertLineBreak" to null
        SoftTextEdit.Kind.COMPOSITION -> "insertCompositionText" to edit.data
        SoftTextEdit.Kind.SUBMIT -> "insertText" to edit.data
    }

    fun hasVisibleBorderStroke(borderWidthPx: Float, borderArgb: Int, borderStyle: Int): Boolean {
        val borderAlpha = (borderArgb ushr 24) and 0xFF
        return borderWidthPx > 0f && borderAlpha != 0 && (borderStyle and 0x0F) != 3
    }

    fun resolveBorderVisualMode(
        bgArgb: Int,
        borderWidthPx: Float,
        borderArgb: Int,
        borderStyle: Int,
    ): BakeInputBorderVisualMode {
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        val hasStroke = hasVisibleBorderStroke(borderWidthPx, borderArgb, borderStyle)
        if (bgAlpha == 0 && !hasStroke) return BakeInputBorderVisualMode.NONE
        // `background-clip: padding-box` (bit 8); spread-only `box-shadow` ring (bit 9).
        val sides = (borderStyle ushr 4) and 0x0F
        val borderIsRing = (borderStyle and 0x200) != 0
        val paddingBox = !borderIsRing && (borderStyle and 0x100) != 0 && sides != 0 && borderWidthPx > 0f
        return if (paddingBox || borderIsRing) {
            BakeInputBorderVisualMode.BOX_DRAWABLE
        } else {
            BakeInputBorderVisualMode.GRADIENT_DRAWABLE
        }
    }
}
