package com.bakenative

import android.graphics.Matrix
import android.graphics.Paint
import android.os.Build
import android.util.Log
import android.view.View

/**
 * The methods that are public from Android 10 and that Android 9 has as hidden methods an app may call
 * (its light greylist). Only this file calls them: tools/android-api/android-9-hidden.json lists them,
 * with the reasons. From Android 10 each is the plain call. On Android 9 a method the device does not
 * have is remembered and logged once, and the fallback runs from then on.
 */
internal object BakeAndroid9Calls {
    class Method(private val name: String) {
        var missing = false
            private set

        /** Tests: behave as a device without this method. */
        var simulateMissing = false
            set(value) {
                field = value
                missing = false
            }

        inline fun <T> callOr(fallback: () -> T, call: () -> T): T {
            if (!missing) {
                try {
                    if (simulateMissing) throw NoSuchMethodError()
                    return call()
                } catch (e: NoSuchMethodError) {
                    onMissing()
                }
            }
            return fallback()
        }

        fun onMissing() {
            missing = true
            Log.e("BakeNative", "This Android 9 device has no $name. BakeNative uses its fallback.")
        }
    }

    val setAnimationMatrix = Method("View.setAnimationMatrix")
    val setTransitionAlpha = Method("View.setTransitionAlpha")
    val getTransitionAlpha = Method("View.getTransitionAlpha")
    val getTextRunAdvances = Method("Paint.getTextRunAdvances")

    /** Returns whether the view is drawn with [matrix]. */
    fun setAnimationMatrix(view: View, matrix: Matrix?): Boolean {
        if (Build.VERSION.SDK_INT >= 29) {
            view.setAnimationMatrix(matrix)
            return true
        }
        return setAnimationMatrix.callOr({ false }) {
            view.setAnimationMatrix(matrix)
            true
        }
    }

    fun transitionAlpha(view: View): Float =
        if (Build.VERSION.SDK_INT >= 29) view.transitionAlpha else getTransitionAlpha.callOr({ 1f }) { view.transitionAlpha }

    /**
     * Ends the hiding of a view by a transition. Without the method AndroidX transitions write the view's
     * own alpha, so [ownAlpha], the opacity from before the transition, comes back.
     */
    fun showAfterTransition(view: View, ownAlpha: Float) {
        if (Build.VERSION.SDK_INT >= 29) view.transitionAlpha = 1f else {
            setTransitionAlpha.callOr({}) { view.transitionAlpha = 1f }
            // BakeView's override may be the one that found the method missing, so ask again.
            if (setTransitionAlpha.missing) view.alpha = ownAlpha
        }
    }

    /** For an override of `setTransitionAlpha`: [callSuper] is its call to the method of [View]. */
    inline fun superSetTransitionAlpha(view: View, alpha: Float, callSuper: () -> Unit) {
        if (Build.VERSION.SDK_INT >= 29) callSuper() else {
            setTransitionAlpha.callOr({ view.alpha = alpha }) { callSuper() }
        }
    }

    /** Writes the advances of `chars[start, end)`, all in one direction, to the same places in [widths]. */
    fun textRunAdvances(paint: Paint, chars: CharArray, start: Int, end: Int, rtl: Boolean, widths: FloatArray) {
        val count = end - start
        if (Build.VERSION.SDK_INT >= 29) {
            paint.getTextRunAdvances(chars, start, count, start, count, rtl, widths, start)
        } else {
            getTextRunAdvances.callOr({ publicTextRunAdvances(paint, chars, start, end, rtl, widths) }) {
                paint.getTextRunAdvances(chars, start, count, start, count, rtl, widths, start)
            }
        }
    }

    /**
     * [Paint.getTextWidths] always resolves the direction itself. A direction override around the run
     * (left-to-right U+202D or right-to-left U+202E, then U+202C) makes it one run in the asked direction.
     */
    fun publicTextRunAdvances(
        paint: Paint, chars: CharArray, start: Int, end: Int, rtl: Boolean, widths: FloatArray,
    ) {
        val count = end - start
        if (count <= 0) return
        val run = CharArray(count + 2)
        run[0] = if (rtl) '\u202e' else '\u202d'
        chars.copyInto(run, 1, start, end)
        run[count + 1] = '\u202c'
        val runWidths = FloatArray(run.size)
        paint.getTextWidths(run, 0, run.size, runWidths)
        runWidths.copyInto(widths, start, 1, count + 1)
    }
}
