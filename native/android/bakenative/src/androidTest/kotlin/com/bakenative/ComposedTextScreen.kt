package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Looper
import android.os.SystemClock
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.lang.reflect.Field
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Modifier
import java.lang.reflect.Proxy

/** The keyboard that hears Android's messages, as in the unit test. [ComposedTextScreen] delivers them. */
internal object KeyboardMessages {
    var keyboard: KoreanTestKeyboard? = null
}

/**
 * A text field on a device, in a window with the focus, with Android's own InputMethodManager. The unit test replaces
 * that manager; here it runs, and decides itself what a keyboard is told.
 *
 * Android sends those messages through an `IInputMethodSession`. [listen] puts a listener in its place, so that they
 * reach [KoreanTestKeyboard] at once and the device's own keyboard, which types nothing here, does not hear them. The
 * session is not public: run with `am instrument --no-hidden-api-checks`. Nothing on the device is changed.
 *
 * A message that begins with "SETUP" says that a test could not start or was disturbed. It is no result for the product.
 */
internal class ComposedTextScreen {
    private class Hook(val holder: Any, val field: Field, val session: Any) {
        /** From Android 13 on, messages to a session in the same process go through this handler, and so arrive later. */
        private val handler = holder.javaClass.declaredFields.find { it.name == "mCustomHandler" }?.apply { isAccessible = true }
        private val oldHandler = handler?.get(holder)

        fun put(listener: Any) {
            field.set(holder, listener)
            handler?.set(holder, null)
        }

        fun restore() {
            field.set(holder, session)
            handler?.set(holder, oldHandler)
        }
    }

    private class Input(activity: Activity) : BakeTextInput(activity) {
        /** Set while a test runs: Android asks for a new connection only when it starts the input again. */
        var onRestart: (() -> Unit)? = null

        override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
            val restarted = onRestart
            onRestart = null
            restarted?.invoke()
            return super.onCreateInputConnection(outAttrs)
        }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, DialogAlertActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val manager = activity.getSystemService(InputMethodManager::class.java)
    private lateinit var input: Input
    private var messages = 0
    private var otherThread = false

    val field: BakeTextInput get() = input

    init {
        try {
            main {
                input = Input(activity)
                activity.setContentView(FrameLayout(activity).apply { addView(input) })
                input.applyFrame(0, 0, 600, 120)
            }
            waitFor("the window has the focus and the field a size") { activity.hasWindowFocus() && input.isLaidOut && input.width > 0 }
            main { assertTrue("SETUP: the field takes the focus", input.requestFocus()) }
            waitFor("Android has started the input of the field") { manager.isActive(input) }
            waitFor("a session of the keyboard is found (is --no-hidden-api-checks set?)") { sessions().isNotEmpty() }
        } catch (failure: Throwable) {
            close()
            throw failure
        }
    }

    fun keyboard(): KoreanTestKeyboard = main { KoreanTestKeyboard(input) }

    fun connect(): InputConnection = main { input.onCreateInputConnection(EditorInfo())!! }

    /**
     * Runs a whole test on the main thread in one go, as the unit test does. Nothing else can start the input again in
     * the meantime, and every message is there when the call that caused it returns.
     */
    fun onMain(test: () -> Unit) = main {
        val hooks = listen()
        var restarts = 0
        input.onRestart = {
            restarts++
            KeyboardMessages.keyboard?.onRestartInput()
        }
        try {
            test()
        } finally {
            input.onRestart = null
            hooks.forEach { it.restore() }
        }
        assertEquals("times the input was started again", 0, restarts)
        assertTrue("SETUP: Android's messages were heard", messages > 0)
        assertEquals("SETUP: a message came on another thread", false, otherThread)
    }

    fun close() {
        KeyboardMessages.keyboard = null
        main { activity.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun listen(): List<Hook> {
        val hooks = sessions()
        assertTrue("SETUP: the session of the keyboard is still there", hooks.isNotEmpty())
        for (hook in hooks) {
            val type = hook.field.type
            val listener = Proxy.newProxyInstance(type.classLoader ?: javaClass.classLoader, arrayOf(type)) { _, method, args ->
                if (method.name == "updateSelection") {
                    // oldStart, oldEnd, newStart, newEnd, composedStart, composedEnd
                    messages++
                    if (Looper.myLooper() != Looper.getMainLooper()) otherThread = true
                    KeyboardMessages.keyboard?.onUpdateSelection(args!![3] as Int, args[4] as Int, args[5] as Int)
                    null
                } else {
                    try {
                        method.invoke(hook.session, *(args ?: emptyArray()))
                    } catch (failure: InvocationTargetException) {
                        throw failure.targetException
                    }
                }
            }
            hook.put(listener)
        }
        return hooks
    }

    /**
     * The sessions the manager holds: a field of its own up to Android 12, one of an object it holds after that. They
     * are found by their type, because the names of the fields changed.
     */
    private fun sessions(): List<Hook> {
        val found = ArrayList<Hook>()
        val seen = ArrayList<Any>()
        fun look(holder: Any, depth: Int) {
            if (seen.any { it === holder }) return
            seen += holder
            for (field in holder.javaClass.declaredFields) {
                if (Modifier.isStatic(field.modifiers) || field.type.isPrimitive) continue
                val name = field.type.name
                val isSession = field.type.simpleName == "IInputMethodSession"
                if (!isSession && !name.startsWith("android.view.inputmethod.")) continue
                field.isAccessible = true
                val value = field.get(holder) ?: continue
                if (isSession) found += Hook(holder, field, value) else if (depth > 0) look(value, depth - 1)
            }
        }
        look(manager, 2)
        return found
    }

    private fun waitFor(what: String, condition: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 8000
        while (!main(condition)) {
            assertTrue("SETUP: $what", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(50)
        }
    }

    /** A failure on the main thread would end the whole run, so it is thrown here instead. */
    private fun <T> main(action: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(action) }
        return result!!.getOrThrow()
    }
}
