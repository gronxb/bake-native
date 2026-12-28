package com.bakenative

import android.app.Activity
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** A mounted field under a flex Text parent keeps its native editor across display: none. */
class HiddenTextInputDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView
    private lateinit var editor: EditText

    @Before
    fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            root = BakeNativeRootView(activity)
            activity.setContentView(root)
            root.loadBundle(null, APP.toByteArray(), 320f, 480f)
            root.hydrate()
        }
        instrumentation.waitForIdleSync()
        editor = main { checkNotNull(findField(root)) { "No mounted TextInput" } }
        displayed("old")
    }

    @After
    fun close() = main {
        root.destroy()
        activity.finish()
    }

    @Test
    fun valueChangesInTheCommitThatHidesThePanel() {
        commit("hide(); value('new')")
        detached()
        commit("show()")
        displayed("new")
    }

    @Test
    fun valueChangesInALaterHiddenCommit() {
        commit("hide()")
        detached()
        commit("value('new')")
        detached()
        commit("show()")
        displayed("new")
    }

    @Test
    fun valueChangesInTheCommitThatHidesTheFieldItself() {
        commit("b.className(field, 'gone'); value('new')")
        detached()
        commit("b.className(field, '')")
        displayed("new")
    }

    @Test
    fun valueChangesWhileTheFieldItselfIsHidden() {
        commit("b.className(field, 'gone')")
        detached()
        commit("value('new')")
        detached()
        commit("b.className(field, '')")
        displayed("new")
    }

    @Test
    fun valueChangesInTheCommitThatRevealsThePanel() {
        commit("hide()")
        detached()
        commit("show(); value('new')")
        displayed("new")
    }

    @Test
    fun unchangedValueLeavesAnUnsentEditAlone() {
        // No input handler echoes the native edit into the app's value.
        main { editor.text.replace(0, editor.length(), "draft") }
        displayed("draft")
        commit("hide()")
        detached()
        commit("show()")
        displayed("draft")
    }

    private fun commit(changes: String) {
        main { root.evalScript("$changes; b.commit();") }
        instrumentation.waitForIdleSync()
    }

    private fun detached() = main {
        assertFalse("hidden editor is still attached", editor.isAttachedToWindow)
        assertNull(findField(root))
    }

    private fun displayed(expected: String) = main {
        assertSame(editor, findField(root))
        assertTrue("editor is attached and visible", editor.isAttachedToWindow && editor.isShown)
        assertEquals(expected, editor.text.toString())
    }

    private fun findField(view: View): BakeTextInput? =
        view as? BakeTextInput
            ?: (view as? ViewGroup)?.let { group ->
                (0 until group.childCount).firstNotNullOfOrNull { findField(group.getChildAt(it)) }
            }

    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private companion object {
        val APP = """
            var b = __bn, panel = b.create(0), label = b.create(1), field = b.create(5);
            b.stylesheet(".gone { display: none }");
            function hide() { b.className(panel, "gone"); }
            function show() { b.className(panel, ""); }
            function value(text) { b.attr(field, "value", text); }
            b.attr(label, "style", "display: flex");
            b.attr(field, "style", "width: 200px; height: 40px");
            value("old");
            b.insert(label, field, null);
            b.insert(panel, label, null);
            b.insert(b.root(), panel, null);
            b.commit();
        """.trimIndent()
    }
}
