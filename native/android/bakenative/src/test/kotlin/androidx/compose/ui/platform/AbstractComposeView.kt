package androidx.compose.ui.platform

import android.content.Context
import android.view.ViewGroup

/** Stands in for Compose's own class of this name, which `:bakenative` does not depend on. */
abstract class AbstractComposeView(context: Context) : ViewGroup(context)
