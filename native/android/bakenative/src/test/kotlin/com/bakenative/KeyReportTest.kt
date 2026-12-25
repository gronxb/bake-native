package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.os.Looper
import android.view.KeyEvent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** The keys the core hears of: for each one whether it is a shortcut. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootThatHearsKeys : ShadowViewGroup() {
    @Implementation
    fun nativeNoteKeyDown(handle: Long, shortcut: Boolean) {
        shortcuts.add(shortcut)
    }

    companion object {
        val shortcuts = ArrayList<Boolean>()
    }
}

/**
 * A hardware key reaches the core, which decides `:focus-visible` by the last input (#444). A `<Modal>` and a sheet
 * have a window of their own, whose keys never pass the root. `KeyReportTests` is the same on iOS.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [ShadowRootThatHearsKeys::class], instrumentedPackages = ["com.bakenative"])
class KeyReportTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    init {
        ShadowRootThatHearsKeys.shortcuts.clear()
        activity.setContentView(root)
        root.layout(0, 0, 600, 1000)
    }

    @After
    fun close() {
        root.dismissSheetDialog(notifyJs = false)
        root.dismissModalDialog(clearNativeViewport = false)
    }

    private fun heardFrom(dispatch: (KeyEvent) -> Boolean, code: Int, meta: Int = 0): List<Boolean> {
        ShadowRootThatHearsKeys.shortcuts.clear()
        for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
            dispatch(KeyEvent(0L, 0L, action, code, 0, meta))
        }
        return ShadowRootThatHearsKeys.shortcuts.toList()
    }

    private fun check(where: String, dispatch: (KeyEvent) -> Boolean) {
        assertEquals("$where: a key, once", listOf(false), heardFrom(dispatch, KeyEvent.KEYCODE_A))
        assertEquals("$where: Shift is no shortcut", listOf(false), heardFrom(dispatch, KeyEvent.KEYCODE_A, KeyEvent.META_SHIFT_ON))
        for (held in listOf(KeyEvent.META_CTRL_ON, KeyEvent.META_ALT_ON, KeyEvent.META_META_ON)) {
            assertEquals("$where: a shortcut", listOf(true), heardFrom(dispatch, KeyEvent.KEYCODE_A, held))
        }
        assertEquals("$where: a system key", emptyList<Boolean>(), heardFrom(dispatch, KeyEvent.KEYCODE_VOLUME_UP))
    }

    private fun check(where: String, dialog: Dialog?) {
        shadowOf(Looper.getMainLooper()).idle()
        check(where, checkNotNull(dialog)::dispatchKeyEvent)
    }

    @Test
    fun aKeyOnThePageReachesTheCore() = check("the page", root::dispatchKeyEvent)

    @Test
    fun aKeyInAModalReachesTheCore() {
        root.presentOrUpdateModalDialog(BakeModalView(activity), 0)
        check("the modal", root.modalState.dialog)
    }

    @Test
    fun aKeyInASheetReachesTheCore() {
        root.presentOrUpdateSheetDialog(BakeModalView(activity))
        check("the sheet", root.sheetState.dialog)
    }
}
