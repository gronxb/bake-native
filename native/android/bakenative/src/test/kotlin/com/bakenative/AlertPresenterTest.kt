package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlertDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertPresenterTest {
    private fun host(activity: Activity, view: View) = BakeViewHost(
        activity, { _, _, _, _ -> }, {}, { _, _ -> }, { _, _, _, _, _ -> },
    ).apply { rootViewProvider = { view } }

    @Test fun frontActivityCannotStealAnotherRootsDialogOrReceiveItsDismissal() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val left = host(a, a.window.decorView)
        val b = Robolectric.buildActivity(Activity::class.java).setup().get()
        b.window.decorView.requestFocus()
        val right = host(b, b.window.decorView)
        val replies = mutableListOf<Long>()
        left.onSettlePromise = { id, _, _ -> replies.add(id) }
        assertEquals(true, left.invokeModule("BakeDialogs", "canPresentAlert"))
        left.invokeModuleWithReqId(1, "BakeDialogs", "showAlert", listOf("{}", "a"))
        shadowOf(Looper.getMainLooper()).idle()
        val first = ShadowAlertDialog.getLatestAlertDialog()
        assertSame(a, first.ownerActivity)
        right.invokeModuleWithReqId(2, "BakeDialogs", "showAlert", listOf("{}", "b"))
        shadowOf(Looper.getMainLooper()).idle()
        val second = ShadowAlertDialog.getLatestAlertDialog()
        assertSame(b, second.ownerActivity)
        left.alerts.dismiss()
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(first.isShowing)
        assertTrue(second.isShowing)
        assertTrue(replies.isEmpty())
        assertFalse(host(a, b.window.decorView).alerts.available())
        assertFalse(host(a, View(a)).alerts.available())
        right.invokeModule("BakeDialogs", "dismissAlert", listOf("b"))
        assertFalse(second.isShowing)
    }

    @Test fun postedTaskRejectsDetachAndIgnoresReset() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = View(a)
        a.setContentView(root)
        val host = host(a, root)
        val replies = mutableListOf<Pair<Long, Boolean>>()
        host.onSettlePromise = { id, ok, _ -> replies.add(id to ok) }
        assertTrue(host.alerts.available())
        host.invokeModuleWithReqId(3, "BakeDialogs", "showAlert", listOf("{}"))
        host.alerts.dismiss()
        host.invokeModuleWithReqId(4, "BakeDialogs", "showAlert", listOf("{}"))
        a.setContentView(View(a))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(4L to false), replies)
        assertEquals(-1, host.invokeModuleWithReqId(5, "BakeDialogs", "showAlert", listOf("{}"))[0])
    }
}
