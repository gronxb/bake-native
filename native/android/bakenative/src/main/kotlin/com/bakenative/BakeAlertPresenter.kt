package com.bakenative

import android.app.Activity
import android.app.AlertDialog
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import kotlin.math.roundToInt

/** An Activity can stay alive after its embedded screen has been removed.
 * Check the decor and token again when the posted UI task actually runs. */
internal class BakeAlertPresenter(private val host: BakeViewHost) {
    private class Request(val id: String?) {
        var dialog: AlertDialog? = null
    }

    private val requests = mutableSetOf<Request>()

    private fun owner(root: View?): Activity? {
        val activity = host.hostActivity() ?: return null
        if (activity.isFinishing || activity.isDestroyed || root?.isAttachedToWindow != true) return null
        if (root.windowToken == null) return null
        // Dialogs and bottom sheets have their own decor. Verify the window's
        // themed context, since a child inflated by this Activity can be added elsewhere.
        val decor = root.rootView
        if (decor !== activity.window.peekDecorView() && decor.context.findHostActivity() !== activity) return null
        return activity
    }

    fun available() = owner(host.rootViewProvider?.invoke()) != null

    fun dismiss(id: String? = null) {
        for (request in requests.toList()) {
            if (id != null && request.id != id) continue
            requests.remove(request)
            request.dialog?.dismiss()
        }
    }

    fun present(reqId: Int, method: String, args: List<Any?>): Array<Any?> {
        val root = host.rootViewProvider?.invoke()
        val activity = owner(root) ?: return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
        val token = root?.windowToken
        val request = Request(if (method == "showAlert") args.getOrNull(1) as? String else null)
        requests.add(request)
        host.mainHandler.post {
            fun finish(ok: Boolean, value: Any?) {
                if (requests.remove(request)) host.onSettlePromise?.invoke(reqId.toLong(), ok, value)
            }
            if (request !in requests) return@post
            if (host.rootViewProvider?.invoke() !== root || owner(root) !== activity || root?.windowToken !== token) {
                finish(false, "E_UNAVAILABLE: root window detached")
                return@post
            }
            try {
                val builder = AlertDialog.Builder(activity)
                val message = argString(args, 0)
                val cancel = when (method) {
                    "confirm" -> false
                    "showAlert" -> -1
                    else -> null
                }
                if (method != "showAlert") builder.setMessage(message)
                when (method) {
                    "showAlert" -> configureButtons(builder, message) { finish(true, it) }
                    "prompt" -> {
                        val field = EditText(activity).apply {
                            isSingleLine = true
                            setText(argString(args, 1))
                            selectAll()
                            contentDescription = "prompt input"
                        }
                        val h = (20f * host.density).roundToInt()
                        val v = (8f * host.density).roundToInt()
                        builder.setView(FrameLayout(activity).apply {
                            setPadding(h, v, h, v)
                            addView(field, FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT)
                        })
                        builder.setPositiveButton(android.R.string.ok) { _, _ -> finish(true, field.text.toString()) }
                        builder.setNegativeButton(android.R.string.cancel) { _, _ -> finish(true, null) }
                    }
                    "confirm" -> {
                        builder.setPositiveButton(android.R.string.ok) { _, _ -> finish(true, true) }
                        builder.setNegativeButton(android.R.string.cancel) { _, _ -> finish(true, false) }
                    }
                    else -> builder.setPositiveButton(android.R.string.ok) { _, _ -> finish(true, null) }
                }
                builder.setOnCancelListener { finish(true, cancel) }
                builder.setOnDismissListener { finish(true, cancel) }
                val dialog = builder.create()
                dialog.setOwnerActivity(activity)
                request.dialog = dialog
                dialog.show()
            } catch (_: RuntimeException) {
                finish(false, "E_UNAVAILABLE: failed to present dialog")
            }
        }
        return arrayOf(2, null)
    }

    private fun configureButtons(builder: AlertDialog.Builder, raw: String, press: (Int) -> Unit) {
        val spec = parseAlertDialogSpec(raw)
        if (spec.title.isNotEmpty()) builder.setTitle(spec.title)
        if (spec.message.isNotEmpty()) builder.setMessage(spec.message)
        builder.setCancelable(spec.cancelable)
        val slots = assignAlertButtonSlots(spec.buttons)
        slots.neutral?.let { slot -> builder.setNeutralButton(slot.text ?: "") { _, _ -> press(slot.index) } }
        slots.negative?.let { slot -> builder.setNegativeButton(slot.text ?: "") { _, _ -> press(slot.index) } }
        slots.positive?.let { slot ->
            if (slot.text == null) builder.setPositiveButton(android.R.string.ok) { _, _ -> press(slot.index) }
            else builder.setPositiveButton(slot.text) { _, _ -> press(slot.index) }
        }
    }
}
