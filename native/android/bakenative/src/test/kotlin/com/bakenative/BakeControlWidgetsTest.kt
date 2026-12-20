package com.bakenative

import android.app.Activity
import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.text.TextUtils
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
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
class BakeControlWidgetsTest {
    private val context = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val values = mutableListOf<String>()

    @Test
    fun selectedLabelKeepsSingleLineGeometryWhenRecycled() {
        val adapter = BakeSelectAdapter(context, listOf("First", "Second"))
        val parent = Spinner(context)
        val first = adapter.getView(0, null, parent)
        val next = adapter.getView(1, first, parent) as TextView
        assertEquals("Second", next.text.toString())
        assertEquals(TextUtils.TruncateAt.END, next.ellipsize)
        assertEquals(1, next.maxLines)
        assertFalse(next.includeFontPadding)
        assertEquals(0, next.paddingTop + next.paddingBottom)
    }

    @Test
    fun dateTimeCommitsOnlyWhenBothDialogsHaveConfirmed() {
        val button = BakePickerButton(context, BakeControlView.KIND_DATETIME) { values.add(it) }
        button.applyValue("2026-12-20T13:42")
        button.performClick()
        val date = ShadowAlertDialog.getLatestAlertDialog() as DatePickerDialog
        assertEquals(2026, date.datePicker.year)
        date.updateDate(2027, 0, 2)
        date.onClick(date, AlertDialog.BUTTON_POSITIVE)
        assertTrue(values.isEmpty())
        val time = ShadowAlertDialog.getLatestAlertDialog() as TimePickerDialog
        time.updateTime(9, 7)
        time.onClick(time, AlertDialog.BUTTON_POSITIVE)
        assertEquals(listOf("2027-01-02T09:07"), values)
    }

    @Test
    fun colorSwatchCommitsOnConfirmationAndClosesWhenDisabled() {
        val button = BakePickerButton(context, BakeControlView.KIND_COLOR) { values.add(it) }
        button.applyValue("#123456")
        button.performClick()
        val dialog = ShadowAlertDialog.getLatestAlertDialog()
        val panel = shadowOf(dialog).view as LinearLayout
        (panel.getChildAt(1) as SeekBar).progress = 255
        assertTrue(values.isEmpty())
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick()
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertEquals(listOf("#ff3456"), values)
        button.performClick()
        val next = ShadowAlertDialog.getLatestAlertDialog()
        assertTrue(next.isShowing)
        button.isEnabled = false
        button.applyValue("#ff3456")
        assertFalse(next.isShowing)
        assertEquals(1, values.size)
    }
}
