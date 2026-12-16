package com.bakenative

import android.content.Context
import android.widget.ProgressBar
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A spinner (RN ActivityIndicator, control kind 6) draws in its CSS `color`, which the core sends
 * as a text meta with no text. The color can come before the spinner exists: the core sends it once.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SpinnerColorTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun host() = BakeViewHost(
        context = context,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    private fun bar(view: BakeControlView) =
        (0 until view.childCount).map { view.getChildAt(it) }.filterIsInstance<ProgressBar>().single()

    @Test
    fun aSpinnerTakesItsColorBeforeAndAfterItExists() {
        val host = host()
        val view = host.createView(8) as BakeControlView
        view.applyFrame(0, 0, 20, 20)
        host.setText(view, "", 0xFFDC2626.toInt(), 14f, 400, 0, 0)
        host.setControl(view, BakeControlView.KIND_SPINNER, "", checked = false, disabled = false, numericValue = 0.0)
        assertEquals(0xFFDC2626.toInt(), bar(view).indeterminateTintList?.defaultColor)
        host.setText(view, "", 0xFF2563EB.toInt(), 14f, 400, 0, 0)
        assertEquals(0xFF2563EB.toInt(), bar(view).indeterminateTintList?.defaultColor)
    }
}
