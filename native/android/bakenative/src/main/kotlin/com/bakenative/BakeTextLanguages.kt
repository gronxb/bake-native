package com.bakenative

import android.content.Context
import android.text.TextPaint

/**
 * Gives a paint all languages of the user, not only the first one. Android picks the font of a Chinese character by
 * them: English fits every font equally, and the first font of the system is a Chinese one, so a second language such
 * as Korean has to be there to count. Measuring and drawing both take them from here.
 *
 * `context` is the one of the view: an app can give a root its own languages with it. The configuration that Android
 * hands to `onConfigurationChanged` is the activity's and does not have them.
 *
 * True when they are other ones than before. An unchanged list makes no object.
 */
internal fun TextPaint.useLanguagesOf(context: Context): Boolean {
    val languages = context.resources.configuration.locales
    if (languages.isEmpty || languages == textLocales) return false
    textLocales = languages
    return true
}
