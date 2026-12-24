package com.bakenative

import android.app.Activity
import android.os.Looper
import android.widget.FrameLayout
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.BakeNativeSubscription
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * JavaScript runs also in a root that is in no window, so what a native module tells it must arrive there (#739).
 * `View.post` keeps it until the root is attached.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class MessagesWithoutAWindowTest {
    private class Sensor : BakeNativeSpecModule("Sensor") {
        val emit = HashMap<String, (Any?) -> Unit>()
        override fun members() = listOf("changed", "stopped").map { name ->
            BakeNativeGenerated.event(name, "double") {
                emit[name] = it
                BakeNativeSubscription { }
            }
        }

        fun send(name: String) = emit.getValue(name)(1.0)
    }

    private val sensor = Sensor()
    private val root: BakeNativeRootView

    init {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        root.registerModule(sensor)
        for (name in listOf("changed", "stopped")) root.host.invokeModule("Sensor", name, listOf(true))
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    private fun heard() = NativeCalls.take().map { it.substringBefore(' ') }.filter { it.startsWith("Sensor.") || it == "direct" }

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        NativeCalls.reset()
    }

    @Test
    fun aModuleEventArrivesBeforeWhatTheHostSendsLater() {
        sensor.send("changed")
        idle()
        root.sendEvent("direct")
        assertEquals(listOf("Sensor.changed", "direct"), heard())
    }

    /** Android hands over what `View.post` kept when the root is attached. */
    @Test
    fun eventsBeforeAndAfterTheAttachArriveInTheirOrder() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val card = FrameLayout(activity)
        activity.setContentView(card)
        idle()
        sensor.send("changed")
        card.addView(root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 56 })
        assertTrue("SETUP: the root is not in the window", root.isAttachedToWindow)
        sensor.send("stopped")
        idle()
        assertEquals(listOf("Sensor.changed", "Sensor.stopped"), heard())
    }

    @Test
    fun aModuleEventFromAnotherThreadArrives() {
        Thread { sensor.send("changed") }.apply { start() }.join()
        assertEquals("on the other thread", emptyList<String>(), heard())
        idle()
        assertEquals(listOf("Sensor.changed"), heard())
    }

    @Test
    fun aModuleEventOnItsWayWhenTheRootEndsArrivesNowhere() {
        sensor.send("changed")
        root.nativeHandle = 0L
        root.destroy()
        idle()
        assertEquals(emptyList<String>(), heard())
    }
}
