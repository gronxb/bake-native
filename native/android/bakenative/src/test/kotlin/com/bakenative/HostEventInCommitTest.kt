package com.bakenative

import android.content.Context
import android.view.View
import android.view.View.MeasureSpec
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private const val ROW = 2L
private const val FIELD = 3L
private const val ECHO = 4L
private const val FIELD_NODE = 8L
private const val ECHO_NODE = 9L

/**
 * The host commits by itself, as after a turn or a resize, and a view reports an event while the batch is applied. Rust
 * holds the document then, so JavaScript hears the event after the batch: once, and in the order in which it came.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = WINDOW_400_BY_800,
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class HostEventInCommitTest {
    private class Echo(context: Context, val emit: ViewEventEmitter) : View(context)

    /** A view of the app that tells each new value from its `Prop`. */
    private class EchoView : NativeView<Echo> {
        override fun definition() = ViewDefinition<Echo> {
            Name(NAME)
            View { context, emit -> Echo(context, emit) }
            Prop("value") { view, value: String -> view.emit("echo", mapOf("value" to value)) }
        }
    }

    private val controller = visibleActivity()
    private lateinit var root: BakeNativeRootView
    private var height = 500
    private val registry get() = root.host.batchRegistry
    private val field get() = registry.lookup(FIELD) as BakeTextInput
    private val events get() = NativeCalls.nodeEvents.map { it.first }

    /** The root is offset and smaller than its window. */
    @Before
    fun open() {
        NativeCalls.reset()
        BakeNativeCustomViewRegistry.register(EchoView())
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(controller.get())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        controller.get().setContentView(FrameLayout(controller.get()).apply { addView(root, FrameLayout.LayoutParams(300, height)) })
        layOut()
        registry.commit {
            registry.createView(ROW, HostNodeKind.View, 0)
            registry.createView(FIELD, HostNodeKind.TextInput, 0)
            registry.createView(ECHO, HostNodeKind.Custom, BakeNativeCustomViewRegistry.typeIdFor(NAME))
            registry.insertChild(1, ROW, 0)
            registry.insertChild(ROW, FIELD, 0)
            registry.insertChild(1, ECHO, 1)
            registry.setHandlers(FIELD, FIELD_NODE, HANDLER_CHANGE or HANDLER_FOCUS or HANDLER_BLUR)
            registry.setHandlers(ECHO, ECHO_NODE, HANDLER_CHANGE)
        }
        shadowOf(controller.get().mainLooper).idle()
        forget()
    }

    @After
    fun close() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        BakeNativeCustomViewRegistry.unregister(NAME)
        NativeCalls.reset()
    }

    private fun forget() {
        NativeCalls.take()
        NativeCalls.nodeEvents.clear()
        NativeCalls.nestedNodeEvents.clear()
    }

    private fun layOut() {
        root.measure(
            MeasureSpec.makeMeasureSpec(300, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        root.layout(40, 120, 340, 120 + height)
    }

    /** The system makes the root shorter, and the commit for the new size applies [batch]. No JavaScript runs. */
    private fun resize(batch: () -> Unit) {
        NativeCalls.inNextCommit = { registry.commit(batch) }
        height -= 40
        layOut()
        shadowOf(controller.get().mainLooper).idle()
        assertNull("SETUP: the new size commits", NativeCalls.inNextCommit)
    }

    private fun assertNothingNested() =
        assertEquals("events while Rust holds the document", emptyList<String>(), NativeCalls.nestedNodeEvents)

    private fun editTheField() {
        field.isFocusableInTouchMode = true
        assertTrue("SETUP: the field has the focus", field.requestFocus())
        field.setText("Seoul")
        shadowOf(controller.get().mainLooper).idle()
        forget()
    }

    @Test
    fun aHiddenFieldTellsItsChangeAndThenItsBlurAfterTheBatch() {
        editTheField()
        resize { registry.removeChild(1, ROW) }
        assertEquals(listOf("change" to "Seoul", "blur" to null), NativeCalls.nodeEvents.toList())
        assertNothingNested()
    }

    @Test
    fun theHandlerOfAHiddenFieldCanChangeThePageAndThePageStillTakesWrites() {
        editTheField()
        NativeCalls.onNodeEvent = { _, type, _ ->
            if (type == "change") registry.commit {
                registry.createView(20, HostNodeKind.View, 0)
                registry.insertChild(1, 20, 0)
            }
        }
        resize { registry.removeChild(1, ROW) }
        assertEquals(listOf("change", "blur"), events)
        assertNotNull("the view of the handler", registry.lookup(20)?.parent)

        resize { registry.setFrame(20, 0f, 0f, 50f, 60f) }
        layOut()
        val box = registry.lookup(20)!!
        assertEquals("the next commit reaches it", 50 to 60, box.width to box.height)
    }

    @Test
    fun aViewOfTheAppTellsFromItsPropAfterTheBatch() {
        val echo = registry.lookup(ECHO)!!
        resize { root.host.setCustomPayload(echo, BakeNativeCustomViewRegistry.typeIdFor(NAME), """{"value":"b"}""") }
        assertEquals(listOf("echo"), events)
        assertNothingNested()
    }

    @Test
    fun anEventOfTheHostWaitsForTheBatch() {
        resize {
            root.sendEvent("ping")
            root.host.onDispatchHostEvent("scrolled", null)
        }
        val calls = NativeCalls.take()
        val sent = calls.filter { "ping" in it || "scrolled" in it }
        assertEquals(calls.toString(), listOf("ping 300.0 x 460.0", "scrolled 300.0 x 460.0"), sent)
    }

    /** A native view answers a promise from its prop setter. */
    @Test
    fun aPromiseIsSettledOnceAfterTheBatchInOrderWithTheEvents() {
        resize {
            root.sendEvent("one")
            root.settlePromise(7, true, "a")
            root.sendEvent("two")
        }
        assertEquals(
            listOf("one 300.0 x 460.0", "settle 7 true a", "two 300.0 x 460.0"),
            NativeCalls.take().filter { "one" in it || "settle" in it || "two" in it },
        )
    }

    @Test
    fun aScriptRunsOnceAfterTheBatchInOrderWithTheEvents() {
        resize {
            root.sendEvent("one")
            root.evalScript("work()")
            root.sendEvent("two")
        }
        assertEquals(
            listOf("one 300.0 x 460.0", "eval work()", "two 300.0 x 460.0"),
            NativeCalls.take().filter { "one" in it || "eval" in it || "two" in it },
        )
    }

    /** Nobody can act on the answer any more, so it is 0, but the event is not lost. */
    @Test
    fun everyDoorKeepsTheOrder() {
        val echo = registry.lookup(ECHO)!!
        var flags = -1
        resize {
            flags = root.host.dispatchEventFlags(FIELD_NODE, "beforeinput", 0.0, null)
            root.host.setCustomPayload(echo, BakeNativeCustomViewRegistry.typeIdFor(NAME), """{"value":"c"}""")
            root.host.onDispatchEvent(FIELD_NODE, "change", 0.0, "d")
        }
        assertEquals(0, flags)
        assertEquals(listOf("beforeinput", "echo", "change"), events)
        assertNothingNested()
    }

    @Test
    fun anEventOutsideABatchIsToldAtOnce() {
        root.host.onDispatchEvent(FIELD_NODE, "change", 0.0, "e")
        assertEquals(listOf("change"), events)
        root.host.dispatchEventFlags(FIELD_NODE, "keydown", 0.0, null)
        assertEquals(listOf("change", "keydown"), events)
        assertNothingNested()
    }

    private companion object {
        const val NAME = "HostEventEcho"
    }
}
