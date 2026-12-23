package com.bakenative

import android.app.Activity
import android.graphics.Rect
import android.view.ViewGroup
import android.view.WindowInsets
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** #557 with nothing that is new in the fix: red on the code before it, green after it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29])
class BakeImeRedTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val decor = activity.window.decorView as ViewGroup

    private fun root(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        decor.addView(root)
        decor.layout(0, 0, 400, 800)
        root.layout(0, 0, 400, 200)
        return root
    }

    private fun insets(system: Int): WindowInsets {
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            @Suppress("DEPRECATION")
            return WindowInsets.Builder().setSystemWindowInsets(android.graphics.Insets.of(0, 0, 0, system))
                .setStableInsets(android.graphics.Insets.of(0, 0, 0, 48)).build()
        }
        return ReflectionHelpers.callConstructor(
            WindowInsets::class.java,
            ClassParameter.from(Rect::class.java, Rect(0, 0, 0, system)),
            ClassParameter.from(Rect::class.java, null),
            ClassParameter.from(Rect::class.java, Rect(0, 0, 0, 48)),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(android.view.DisplayCutout::class.java, null),
        )
    }

    @Test
    fun adjustResizeIsOpen() {
        val root = root()
        val attachInfo = ReflectionHelpers.getField<Any>(decor, "mAttachInfo")
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl"), "mLastWindowInsets", insets(300))
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        assertEquals(true, root.handleKeyboardModuleCallTyped("isVisible"))
    }

    @Test
    fun theKeyboardIsNoSafeArea() {
        val root = root()
        root.dispatchApplyWindowInsets(insets(300))
        assertEquals(48, root.windowSafeBottomPx)
    }
}
