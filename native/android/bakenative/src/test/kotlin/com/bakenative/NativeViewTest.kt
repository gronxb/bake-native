package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import com.bakenative.batch.HostNodeKind
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NativeViewTest {
    private class GreetingView : NativeView<TextView> {
        override fun definition() = ViewDefinition<TextView> {
            Name("GreetingView")
            View { context, emit ->
                TextView(context).apply {
                    setOnClickListener { emit("select", mapOf("text" to text.toString())) }
                }
            }
            Prop("text") { label, value: String? -> label.text = value }
            Prop("enabled") { label, value: Boolean -> label.isEnabled = value }
            Prop("scores") { label, scores: List<Int> -> label.tag = scores.sum() }
        }
    }

    @Test
    fun collidingNamesCannotReplaceOrRemoveAnotherViewsFactory() {
        val registry = BakeNativeCustomViewRegistry
        val id = registry.typeIdFor("DarkTab")
        assertEquals(id, registry.typeIdFor("NewView"))
        registry.register("DarkTab") { TextView(it) }
        try {
            registry.register("DarkTab") { TextView(it).apply { text = "updated" } }
            assertThrows(IllegalArgumentException::class.java) { registry.register("NewView") { TextView(it) } }
            registry.unregister("NewView")
            assertTrue(registry.isRegistered(id))
            assertTrue(registry.isRegistered(registry.typeIdFor("WebView")))
            assertFalse(registry.isRegistered(registry.typeIdFor("MissingView")))
            assertEquals("updated", (registry.create(id, RuntimeEnvironment.getApplication()) as TextView).text)
        } finally {
            registry.unregister("DarkTab")
        }
    }

    @Test
    fun aViewCanBeRegisteredAfterTheBundleLoadedAndBeforeItsFirstUse() {
        val registry = BakeNativeCustomViewRegistry
        val host = BakeViewHost(
            context = RuntimeEnvironment.getApplication(),
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val late = registry.typeIdFor("LateView")
        val tooLate = registry.typeIdFor("TooLateView")
        fun isRegistered(typeId: Int) =
            host.invokeModule("BakeViews", "isRegistered", listOf(typeId.toDouble()))
        try {
            assertEquals(false, isRegistered(late))
            registry.register("LateView") { TextView(it) }
            assertEquals(true, isRegistered(late))
            assertTrue(host.createCustomView(9, late) is TextView)

            // The baked first screen creates the view before JavaScript asks: one empty box, then the view.
            assertFalse(host.createCustomView(9, tooLate) is TextView)
            registry.register("TooLateView") { TextView(it) }
            assertEquals(false, isRegistered(tooLate))
            assertEquals(true, isRegistered(tooLate))
            assertTrue(host.createCustomView(9, tooLate) is TextView)
        } finally {
            registry.unregister("LateView")
            registry.unregister("TooLateView")
        }
    }

    @Test
    fun propsAndEventsStayBoundToEachInstanceUntilRelease() {
        val events = mutableListOf<Triple<Long, String, String>>()
        val host = BakeViewHost(
            context = RuntimeEnvironment.getApplication(),
            onDispatchEvent = { ptr, event, _, payload ->
                events.add(Triple(ptr, event, JSONObject(payload as String).getString("text")))
            },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val typeId = BakeNativeCustomViewRegistry.typeIdFor("GreetingView")
        BakeNativeCustomViewRegistry.register(GreetingView())
        try {
            host.batchRegistry.createView(2, HostNodeKind.Custom, typeId)
            val first = host.resolveView(2) as ViewGroup
            val second = host.createCustomView(9, typeId) as ViewGroup
            val label = first.getChildAt(0) as TextView
            val other = second.getChildAt(0) as TextView
            // The app's view is measured only in a window.
            val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
            activity.setContentView(FrameLayout(activity).apply { addView(first) })
            shadowOf(Looper.getMainLooper()).idle()
            host.setFrame(first, 10f, 20f, 100f, 30f)
            assertEquals(100, first.width)
            assertEquals(first.width, label.width)
            assertEquals(first.height, label.height)
            host.setHandlers(first, 7L, 1 shl 9)
            host.setHandlers(second, 8L, 1 shl 9)
            host.setCustomPayload(first, typeId, """{"text":"A","scores":[1,2.0],"enabled":false}""")
            assertEquals(3, label.tag)
            assertFalse(label.isEnabled)
            host.setCustomPayload(first, typeId, """{"text":12,"scores":[1,2.5],"enabled":true}""")
            assertEquals("A", label.text.toString())
            assertEquals(3, label.tag)
            assertTrue(label.isEnabled)
            host.setCustomPayload(second, typeId, """{"text":"B"}""")
            host.setCustomPayload(second, typeId, "{")
            other.performClick()
            label.performClick()
            host.setCustomPayload(first, typeId, "{}")
            assertEquals("", label.text.toString())
            host.batchRegistry.releaseView(2)
            label.performClick()
            other.performClick()
            assertEquals(listOf(Triple(8L, "select", "B"), Triple(7L, "select", "A"), Triple(8L, "select", "B")), events)
        } finally {
            BakeNativeCustomViewRegistry.unregister(typeId)
        }
    }

    @Test
    fun duplicatePropsAreRejectedBeforeReplacingTheFactory() {
        assertThrows(IllegalArgumentException::class.java) {
            ViewDefinition<TextView> {
                Name("GreetingView")
                View { context -> TextView(context) }
                Prop("text") { label, text: String -> label.text = text }
                Prop("text") { label, text: String -> label.hint = text }
            }
        }
    }
}
