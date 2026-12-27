package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeSpecModule
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * `__bnAllowedMethods` as JavaScript reads it: the members that a root names go through JNI into a real Hermes. Two
 * roots share a window, each smaller than it and not at its corner. Needs the JNI libraries.
 */
class ModuleMemberListDeviceTest {
    private class Named(name: String, private vararg val functions: String) : BakeNativeSpecModule(name) {
        override fun members() = functions.map { name -> BakeNativeGenerated.function(name, emptyList(), "string") { name } }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val roots = ArrayList<BakeNativeRootView>()
    private lateinit var activity: Activity
    private lateinit var window: FrameLayout

    @Before
    fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            window = FrameLayout(activity)
            activity.setContentView(window)
        }
    }

    @After
    fun close() = main {
        roots.forEach { it.destroy() }
        activity.finish()
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    /** Loads a page in a new root, which reports to the list that this returns. */
    private fun load(topDp: Int, setUp: (BakeNativeRootView) -> Unit = {}): List<String> {
        val heard = ArrayList<String>()
        main {
            val dp = activity.resources.displayMetrics.density
            val root = BakeNativeRootView(activity)
            roots += root
            val place = FrameLayout.LayoutParams((200 * dp).toInt(), (80 * dp).toInt())
            place.leftMargin = (24 * dp).toInt()
            place.topMargin = (topDp * dp).toInt()
            window.addView(root, place)
            setUp(root)
            root.registerModule("Notes") { _, args -> heard += args.first().toString(); null }
            root.loadBundle(null, PAGE.toByteArray(), 200f, 80f)
            root.hydrate()
        }
        return heard
    }

    private fun rest() {
        SystemClock.sleep(400)
        instrumentation.waitForIdleSync()
    }

    @Test
    fun javaScriptReadsTheMembersOfTheBuiltinModules() {
        val heard = load(topDp = 120)
        rest()
        assertEquals(
            listOf(
                "Haptics impact,notification,selection",
                "Linking canOpenURL,getInitialURL,getInitialURLSync,openNotificationSettings,openSettings,openURL",
                "Shop no list",
                // A module that is only a handler names nothing.
                "Notes no list",
            ),
            main { heard.toList() },
        )
    }

    @Test
    fun javaScriptOfEachRootReadsTheMembersOfItsOwnModules() {
        val first = load(topDp = 120) { it.registerModule(Named("Shop", "open", "close")) }
        val second = load(topDp = 240) { it.registerModule(Named("Linking", "openShop")) }
        rest()
        val (ofFirst, ofSecond) = main { first.toList() to second.toList() }
        assertEquals("Shop close,open", ofFirst.getOrNull(2))
        assertEquals("Shop no list", ofSecond.getOrNull(2))
        assertEquals("Linking openShop", ofSecond.getOrNull(1))
    }

    private companion object {
        val PAGE = """
            var lists = globalThis.__bnAllowedMethods || {};
            ["Haptics", "Linking", "Shop", "Notes"].forEach(function (name) {
              var text = Array.isArray(lists[name]) ? lists[name].slice().sort().join() : "no list";
              __bn.invokeModule("Notes", "tell", [name + " " + text]);
            });
            __bn.commit();
        """.trimIndent()
    }
}
