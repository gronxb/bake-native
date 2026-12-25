package com.bakenative

import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.view.View
import android.widget.ImageView
import com.bakenative.batch.CountedLines
import java.nio.ByteBuffer

internal fun BakeViewHost.setTextImpl(
    view: View,
    utf8: String,
    argb: Int,
    fontSizeDp: Float,
    weight: Int,
    maxLines: Int,
    textAlign: Int,
    italic: Boolean,
    textDecoration: Int,
    textOverflow: Int,
    direction: Int,
    lineHeightDp: Float,
    letterSpacingDp: Float,
    insetTopDp: Float,
    insetRightDp: Float,
    insetBottomDp: Float,
    insetLeftDp: Float,
) {
    // A text field (`<input>` / `<textarea>`): apply CSS text style and content-box insets.
    if (view is BakeTextInput) {
        view.applyTextStyle(
            argb = argb,
            fontSizePx = fontSizeDp * density,
            weight = weight,
            italic = italic,
            textAlign = textAlign,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
            lineHeightPx = lineHeightDp * density,
        )
        return
    }
    // A spinner: its color (RN ActivityIndicator `color`); it has no text.
    if (view is BakeControlView && view.authorLabel == null) {
        view.applySpinnerColor(argb)
        return
    }
    // A select whose box is the author's: its selected option's label, drawn as text.
    ((view as? BakeControlView)?.authorLabel ?: view as? BakeText)?.let { tv ->
        tv.bundleAssetPrefix = bundleAssetPrefix
        tv.bundleDir = bundleDir
        tv.applyText(
            str = utf8,
            argb = argb,
            fontSizePx = fontSizeDp * density,
            weight = weight,
            maxLines = maxLines,
            textAlign = textAlign,
            italic = italic,
            textDecoration = textDecoration,
            textOverflow = textOverflow,
            direction = direction,
            lineHeightPx = lineHeightDp * density,
            letterSpacingPx = letterSpacingDp * density,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
        )
    }
}

internal fun BakeViewHost.setTextInsets(
    view: View, topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float, counted: CountedLines,
) {
    val text = (view as? BakeControlView)?.authorLabel ?: view as? BakeText ?: return
    text.applyTextInsets(topDp * density, rightDp * density, bottomDp * density, leftDp * density)
    text.applyCountedLines(counted)
}

internal fun BakeViewHost.setImageImpl(
    view: View,
    src: String,
    objectFit: Int,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
    insetTopDp: Float,
    insetRightDp: Float,
    insetBottomDp: Float,
    insetLeftDp: Float,
) {
    if (view is BakeImageView) {
        view.bundleAssetPrefix = bundleAssetPrefix
        view.bundleDir = bundleDir
        view.applySource(
            src = src,
            objectFit = objectFit,
            posXPct = posXPct,
            posXPx = posXPx,
            posYPct = posYPct,
            posYPx = posYPx,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
        )
    }
}

internal fun presentCanvasImpl(view: View, width: Int, height: Int, rgba: ByteBuffer) {
    val target = view as? ImageView ?: return
    val previous = (target.drawable as? BitmapDrawable)?.bitmap
    val bitmap = previous?.takeIf { it.width == width && it.height == height }
        ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bitmap.copyPixelsFromBuffer(rgba)
    if (previous === bitmap) target.invalidate() else target.setImageBitmap(bitmap)
}

internal fun applyEffectsBitmapImpl(
    view: View,
    outsetLeftPx: Float,
    outsetTopPx: Float,
    outsetRightPx: Float,
    outsetBottomPx: Float,
    widthPx: Int,
    heightPx: Int,
    rgba: ByteBuffer,
) {
    when (view) {
        is BakeView -> view.applyEffectsBitmap(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
        is BakeText -> view.applyEffectsBitmap(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
    }
}

internal fun clearEffectsBitmapImpl(view: View) {
    when (view) {
        is BakeView -> view.clearEffectsBitmap()
        is BakeText -> view.clearEffectsBitmap()
    }
}

internal fun BakeViewHost.setCustomPayloadImpl(view: View, customTypeId: Int, payload: String) {
    when (view) {
        is BakeSvgView -> view.applySvgWithColor(payload, customTypeId, customTypeId != 0)
        is BakeHeaderView -> {
            view.applyHeaderPayload(payload)
            onHeaderUpdated?.invoke(view)
        }
        is BakeTabBarView -> view.applyTabBarPayload(payload)
        is BakeControlView -> when (view.declaredKind) {
            BakeControlView.KIND_NONE, BakeControlView.KIND_SELECT, BakeControlView.KIND_SLIDER ->
                view.applySelectPayload(payload, customTypeId == CUSTOM_TYPE_AUTHOR_CONTROL)
        }
        is BakeVideoView -> {
            view.bundleAssetPrefix = bundleAssetPrefix
            view.bundleDir = bundleDir
            view.applyVideoPayload(payload)
        }
        is BakeText -> view.setInlineAccessibility(payload)
        is BakeTextInput -> view.applyPayload(payload)
        is BakeNativeCustomView -> view.applyCustomPayload(payload)
    }
}

internal fun setControlImpl(
    view: View,
    controlKind: Int,
    value: String,
    checked: Boolean,
    disabled: Boolean,
    numericValue: Double,
) {
    when (view) {
        is BakeTextInput -> view.applyControlValue(value, disabled)
        is BakeControlView -> view.applyControl(controlKind, value, checked, disabled, numericValue)
        is BakeSwitchView -> view.applySwitch(checked, disabled)
    }
}

internal fun BakeViewHost.setBackgroundImageImpl(
    view: View,
    url: String,
    sizeMode: Int,
    repeatMode: Int,
    widthAuto: Boolean,
    heightAuto: Boolean,
    widthPct: Float,
    widthPx: Float,
    heightPct: Float,
    heightPx: Float,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
) {
    when (view) {
        is BakeView -> view.applyBackgroundImage(
            url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        )
        is BakeText -> view.applyBackgroundImage(
            url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        )
    }
}

internal fun BakeViewHost.invokeViewCommandJsiImpl(
    view: View?,
    nodeKey: Long,
    viewName: String,
    cmdName: String,
    argsObj: Any?,
): Array<Any?> {
    // Hermes command keys and generational event IDs have separate lifetimes.
    // Rust resolves the live command target, even when no handlers are bound.
    val target = view ?: return arrayOf(1, null)
    return invokeOnView(target, viewName, cmdName, argsObj as? List<*> ?: emptyList<Any?>())
}

internal fun BakeViewHost.invokeViewCommandTyped(
    nodeKey: Long,
    viewName: String,
    cmdName: String,
    args: List<Any?>,
): Array<Any?> {
    val view = nodeViews[nodeKey and BakeViewHost.NODE_KEY_MASK]?.get() ?: return arrayOf(1, null)
    return invokeOnView(view, viewName, cmdName, args)
}

private fun invokeOnView(view: View, viewName: String, cmdName: String, args: List<*>): Array<Any?> {
    return try {
        when (view) {
            is BakeVideoView -> when (cmdName) {
                "play" -> {
                    view.play()
                    arrayOf(1, null)
                }
                "pause" -> {
                    view.pause()
                    arrayOf(1, null)
                }
                "seek" -> {
                    val secs = (args.firstOrNull() as? Number)?.toDouble() ?: Double.NaN
                    if (secs.isFinite()) view.seek(secs)
                    arrayOf(1, null)
                }
                "setMuted" -> {
                    view.setMuted(args.firstOrNull() == true)
                    arrayOf(1, null)
                }
                "setVolume" -> {
                    val vol = (args.firstOrNull() as? Number)?.toDouble() ?: 1.0
                    if (vol.isFinite()) view.setVolume(vol.toFloat())
                    arrayOf(1, null)
                }
                "setLoop" -> {
                    view.setLoop(args.firstOrNull() == true)
                    arrayOf(1, null)
                }
                else -> arrayOf(-1, "unknown Video command: $cmdName")
            }
            is BakeModalView -> when (cmdName) {
                "showModal" -> {
                    view.visibility = View.VISIBLE
                    arrayOf(1, null)
                }
                "hideOverlay" -> {
                    view.visibility = View.GONE
                    arrayOf(1, null)
                }
                else -> arrayOf(-1, "unknown Modal command: $cmdName")
            }
            else -> arrayOf(-1, "unknown view command: $viewName.$cmdName")
        }
    } catch (t: Throwable) {
        arrayOf(-1, t.message ?: t.javaClass.simpleName)
    }
}

internal fun BakeViewHost.dispatchHeaderItemPress(header: BakeHeaderView, itemId: String) {
    val nodePtr = viewNodePtrs[header] ?: return
    onDispatchEvent(nodePtr, "headeritem", 0.0, itemId)
}

internal fun BakeViewHost.dispatchDialogDismissForView(view: View): Boolean {
    val nodePtr = viewNodePtrs[view] ?: return false
    onDispatchEvent(nodePtr, "dismiss", 0.0, null)
    return true
}
