package com.bakenative

import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.Dialog
import android.app.TimePickerDialog
import android.content.Context
import android.graphics.Color
import android.text.format.DateFormat
import android.widget.Button
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Locale

/** Compact input. The platform pickers open only on activation, never during batch replay. */
internal class BakePickerButton(
    context: Context,
    private val kind: Int,
    private val onPick: (String) -> Unit,
) : Button(context) {
    private var value = ""
    private var picker: Dialog? = null

    init {
        isAllCaps = false
        setSingleLine()
        setPadding(0, 0, 0, 0)
        setOnClickListener {
            if (!isEnabled || picker != null) return@setOnClickListener
            when (kind) {
                BakeControlView.KIND_COLOR -> showColor()
                BakeControlView.KIND_TIME -> showTime(null)
                else -> showDate()
            }
        }
    }

    fun applyValue(next: String) {
        if (!isEnabled || next != value) dismissPicker()
        value = next
        contentDescription = value
        if (kind == BakeControlView.KIND_COLOR) setBackgroundColor(color()) else text = value
    }

    fun dismissPicker() {
        picker?.dismiss()
        picker = null
    }

    override fun onDetachedFromWindow() {
        dismissPicker()
        super.onDetachedFromWindow()
    }

    private fun show(dialog: Dialog) {
        picker = dialog
        dialog.setOnDismissListener { if (picker === dialog) picker = null }
        dialog.show()
    }

    private fun choose(next: String) {
        if (!isEnabled || next == value) return
        applyValue(next)
        onPick(next)
    }

    private fun showDate() {
        val date = try {
            LocalDate.parse(value.substringBefore('T'))
        } catch (_: DateTimeParseException) {
            LocalDate.now()
        }
        show(DatePickerDialog(context, { _, year, month, day ->
            val selected = LocalDate.of(year, month + 1, day)
            if (kind == BakeControlView.KIND_DATETIME) showTime(selected) else choose(selected.toString())
        }, date.year, date.monthValue - 1, date.dayOfMonth))
    }

    private fun showTime(date: LocalDate?) {
        val time = try {
            LocalTime.parse(value.substringAfter('T'))
        } catch (_: DateTimeParseException) {
            LocalTime.now()
        }
        show(TimePickerDialog(context, { _, hour, minute ->
            val selected = LocalTime.of(hour, minute).format(DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT))
            choose(if (date == null) selected else "${date}T$selected")
        }, time.hour, time.minute, DateFormat.is24HourFormat(context)))
    }

    private fun color(): Int = value.takeIf { it.length == 7 && it.startsWith('#') }
        ?.drop(1)?.toIntOrNull(16)?.or(Color.BLACK) ?: Color.BLACK

    // Android has no platform color dialog. Use three native channel sliders and a live swatch.
    private fun showColor() {
        val panel = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        val preview = TextView(context)
        panel.addView(preview)
        val initial = color()
        val channels = intArrayOf(Color.red(initial), Color.green(initial), Color.blue(initial))
        fun refresh() {
            val rgb = Color.rgb(channels[0], channels[1], channels[2])
            preview.setBackgroundColor(rgb)
            preview.setTextColor(if (Color.luminance(rgb) > 0.18f) Color.BLACK else Color.WHITE)
            preview.text = String.format(Locale.ROOT, "#%06x", rgb and 0xffffff)
        }
        refresh()
        channels.forEachIndexed { index, channel ->
            val slider = SeekBar(context)
            slider.contentDescription = "RGB"[index].toString()
            slider.max = 255
            slider.progress = channel
            slider.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {
                    channels[index] = progress
                    refresh()
                }
                override fun onStartTrackingTouch(bar: SeekBar) {}
                override fun onStopTrackingTouch(bar: SeekBar) {}
            })
            panel.addView(slider)
        }
        show(AlertDialog.Builder(context)
            .setView(panel)
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok) { _, _ -> choose(preview.text.toString()) }
            .create())
    }
}
