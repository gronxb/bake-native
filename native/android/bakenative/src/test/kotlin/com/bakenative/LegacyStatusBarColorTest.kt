package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.view.View
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@Suppress("DEPRECATION")
class LegacyStatusBarColorTest {
    @Test
    fun opaqueBarFollowsThePageOnlyAfterOptIn() = checkBar(34, Color.LTGRAY)

    @Test
    fun transparentBarStaysTransparent() = checkBar(35, Color.TRANSPARENT)

    private fun checkBar(target: Int, original: Int) {
        val info = RuntimeEnvironment.getApplication().applicationInfo
        val previous = info.targetSdkVersion
        info.targetSdkVersion = target
        try {
            Robolectric.buildActivity(Activity::class.java).setup().use { controller ->
                val activity = controller.get()
                assertEquals(target, activity.applicationInfo.targetSdkVersion)
                activity.actionBar?.hide()
                val window = activity.window
                window.statusBarColor = original
                BakeBarIcons.set(window, BakeBarIcons.DARK)
                val container = FrameLayout(activity)
                activity.setContentView(container)
                BakeNativeRootView.skipNativeInitForTest = true
                val root = try {
                    BakeNativeRootView(activity)
                } finally {
                    BakeNativeRootView.skipNativeInitForTest = false
                }
                container.addView(root)
                fun check(color: Int, darkIcons: Boolean) {
                    assertEquals(color, window.statusBarColor)
                    assertEquals(darkIcons, BakeBarIcons.of(window) and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR != 0)
                }
                root.syncSystemBarsToPageBackground(Color.BLACK)
                check(original, true)
                root.syncsHostWindowChrome = true
                check(if (target == 34) Color.BLACK else Color.TRANSPARENT, false)
                root.syncSystemBarsToPageBackground(Color.WHITE)
                check(if (target == 34) Color.WHITE else Color.TRANSPARENT, true)
                root.syncSystemBarsToPageBackground(Color.BLACK)
                container.removeView(root)
                check(original, true)
                root.destroy()
            }
        } finally {
            info.targetSdkVersion = previous
        }
    }
}
