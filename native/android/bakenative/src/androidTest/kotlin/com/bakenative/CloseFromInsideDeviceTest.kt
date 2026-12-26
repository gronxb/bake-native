package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.BakeNativeSubscription
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * `destroy()` from code that the root itself called: a module method, or a view of the app that the core resizes (#890).
 * The root is smaller than the window and not at its corner. Needs the JNI libraries.
 */
class CloseFromInsideDeviceTest {
    /** The app's module. It counts how often it had to let go. */
    private class Notes : BakeNativeSpecModule("Notes") {
        val saved = mutableListOf<String>()
        var releases = 0
        var onRelease: (() -> Unit)? = null
        override fun members(): List<BakeNativeMember> = listOf(
            BakeNativeGenerated.function("save", listOf(BakeNativeMember.Parameter("text", "string", false)), "string") { args ->
                saved += args[0] as String
                "saved ${args[0]}"
            },
        )
        override fun releaseResources() { releases += 1; onRelease?.invoke() }
    }

    private inner class ResizedView : View(activity) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            if (oldw > 0 && w != oldw) onResize?.invoke()
        }
    }

    private inner class MeasuredView : View(activity) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val before = measuredWidth
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            if (before > 0 && measuredWidth != before) onResize?.invoke()
        }
    }

    /** One root in the window, and whether what it owned is gone. */
    private inner class Page(left: Int, top: Int, app: String) {
        val root = BakeNativeRootView(activity)
        val notes = Notes()
        var closing: () -> Unit = ::destroy
        var emptyAtOnce = false
        var freedInsideTheCall = false

        init {
            val dp = activity.resources.displayMetrics.density
            root.registerModule(notes)
            root.registerModule("Screen") { _, _ -> closing(); "closed" }
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (left * dp).toInt()
            size.topMargin = (top * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, (BOX + app).toByteArray(), 280f, 160f)
            root.hydrate()
        }

        fun destroy() {
            root.destroy()
            emptyAtOnce = root.nativeHandle == 0L && root.pageScrollView.parent == null
            freedInsideTheCall = root.host.onDocumentEnded == null
        }

        fun assertAllGone() {
            assertTrue("empty at once", emptyAtOnce)
            assertFalse("the code that closed it still ran", freedInsideTheCall)
            assertNull("freed after the call", root.host.onDocumentEnded)
            assertFalse("no layer in front is left", root.modalState.dialog?.isShowing == true || root.sheetState.dialog?.isShowing == true)
        }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var parent: FrameLayout
    private var onResize: (() -> Unit)? = null

    @Before fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            parent = FrameLayout(activity)
            activity.setContentView(parent)
            BakeNativeCustomViewRegistry.register(RESIZED) { ResizedView() }
            BakeNativeCustomViewRegistry.register(MEASURED) { MeasuredView() }
        }
    }

    @After fun close() = main { activity.finish() }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun page(app: String, top: Int = 120): Page {
        lateinit var page: Page
        main { page = Page(24, top, app) }
        rest()
        return page
    }

    private fun rest(ms: Long = 300) {
        SystemClock.sleep(ms)
        instrumentation.waitForIdleSync()
    }

    private fun box(view: View): View? =
        if (view.hasOnClickListeners()) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { box(g.getChildAt(it)) } }

    private fun press(view: View) {
        main { assertTrue(checkNotNull(box(view)).performClick()) }
        rest()
    }

    @Test fun javaScriptGoesOnToItsEndAndThenEverythingIsFreed() {
        for (start in listOf(
            "function pressed() { closeAndGoOn(); } __bn.commit();",
            "__bn.commit(); closeAndGoOn();",
            "__bn.commit(); setTimeout(closeAndGoOn, 5);",
            "__bn.commit(); requestAnimationFrame(closeAndGoOn);",
        )) {
            val page = page(GO_ON + start)
            if (start.startsWith("function pressed")) press(page.root)
            page.assertAllGone()
            assertEquals(start, listOf("after"), page.notes.saved)
            assertEquals("at the end, and once more for the call after it", 2, page.notes.releases)
        }
    }

    @Test fun aThrowAfterDestroyFreesToo() {
        val page = page("function pressed() { close(); throw new Error('after'); } __bn.commit();")
        press(page.root)
        page.assertAllGone()
        assertEquals(1, page.notes.releases)
    }

    @Test fun destroyTwiceInOneCall() {
        val page = page("function pressed() { close(); close(); save('end'); } __bn.commit();")
        press(page.root)
        assertEquals(listOf("end"), page.notes.saved)
        assertNull(page.root.host.onDocumentEnded)
    }

    /** What `destroy()` ends calls the app, and the app closes the root there too. */
    @Test fun destroyInsideDestroyFreesOnce() {
        for (fromInside in listOf(false, true)) {
            val page = page("function pressed() { close(); save('end'); } __bn.commit();")
            var cancels = 0
            page.root.moduleSubscriptions["Notes.changed"] = BakeNativeSubscription { if (cancels++ == 0) page.root.destroy() }
            page.notes.onRelease = { if (page.notes.releases == 1) page.root.destroy() }
            if (fromInside) press(page.root) else main { page.root.destroy() }
            rest()
            assertEquals(1, cancels)
            assertEquals(0L, page.root.nativeHandle)
            assertEquals("once more for the call after it", if (fromInside) 2 else 1, page.notes.releases)
            if (fromInside) page.assertAllGone()
        }
    }

    @Test fun aRootClosesAnotherAndWorksOn() {
        val app = "function pressed() { close(); save('pressed'); } __bn.commit();"
        val two = page(app, top = 320)
        val one = page(app)
        one.closing = { two.root.destroy() }
        press(one.root)
        press(one.root)
        assertEquals(0L, two.root.nativeHandle)
        assertEquals(listOf("pressed", "pressed"), one.notes.saved)
        main { one.root.destroy() }
    }

    @Test fun aViewOfTheAppClosesWhileTheCoreLaysOut() = closesWhileTheCoreLaysOut(RESIZED)

    /** The core's frame measures a view of the app first, and lays it out after that. */
    @Test fun aViewOfTheAppClosesInItsMeasure() = closesWhileTheCoreLaysOut(MEASURED)

    private fun closesWhileTheCoreLaysOut(view: String) {
        // JavaScript returns first, the core returns first, and the core works without any JavaScript.
        for (order in listOf("core", "javascript", "core alone")) {
            val page = page(
                """
                var own = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(view)});
                __bn.style(own, 3, 90, 0);
                __bn.style(own, 4, 20, 0);
                __bn.insert(root, own, null);
                var wide = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(view)});
                __bn.style(wide, 4, 20, 0);
                __bn.insert(root, wide, null);
                function pressed() {
                  if ("$order" === "core") return close();
                  __bn.style(own, 3, 50, 0);
                  __bn.commit();
                  save("end");
                }
                __bn.commit();
                """.trimIndent(),
            )
            var closes = 0
            onResize = {
                if (closes++ == 0) {
                    // The box's press runs JavaScript, which closes and returns before the core does.
                    if (order == "core") checkNotNull(box(page.root)).performClick() else page.destroy()
                }
            }
            if (order == "javascript") press(page.root) else main {
                page.root.layoutParams = page.root.layoutParams.apply { width -= 40 }
            }
            rest()
            onResize = null
            assertTrue(order, closes > 0)
            assertEquals(order, 0L, page.root.nativeHandle)
            assertNull(order, page.root.host.onDocumentEnded)
            assertEquals(order, if (order == "javascript") listOf("end") else emptyList<String>(), page.notes.saved)
        }
    }

    /**
     * `onLayout` after a commit of the host: a new size, a new text size, and one frame of a transition (#579). `height`
     * is the only size that has transitions, and this one still runs when the test ends, so only a frame can have told
     * the listener.
     */
    @Test fun aLayoutListenerCloses() {
        for (cause in listOf("size", "text", "frame")) {
            val page = page(
                OBSERVED + """
                if ("$cause" === "size") __bn.attr(watched, "style", "width: 100%; height: 20px");
                if ("$cause" === "frame") __bn.attr(watched, "style", "width: 100px; height: 20px; transition: height 2s linear");
                function told() { close(); save("end"); }
                __bn.commit();
                if ("$cause" === "frame") setTimeout(function () {
                  __bn.attr(watched, "style", "width: 100px; height: 220px; transition: height 2s linear");
                  __bn.commit();
                }, 5);
                """.trimIndent(),
            )
            if (cause != "frame") {
                assertTrue("$cause: nothing told yet", page.notes.saved.isEmpty())
                main {
                    if (cause == "text") page.root.fontScaleOverride = 2f
                    else page.root.layoutParams = page.root.layoutParams.apply { width -= 40 }
                }
            }
            rest(600)
            assertEquals(cause, listOf("end"), page.notes.saved)
            page.assertAllGone()
        }
    }

    /** The frames of a transition that leaves every box alone make no call for the layout listeners. */
    @Test fun aFrameThatChangesNoBoxTellsNoLayoutListener() {
        val page = page(
            OBSERVED + """
            function told() { save("told"); }
            var others = globalThis.__bnDispatch;
            globalThis.__bnDispatch = function (key, type) {
              if (type === "transitionend") save("end");
              return others(key, type);
            };
            __bn.handlers(watched, ${1 shl 9 or (1 shl 12)});
            __bn.attr(watched, "style", "height: 20px; opacity: 1; transition: opacity 200ms linear");
            __bn.commit();
            setTimeout(function () {
              __bn.attr(watched, "style", "height: 20px; opacity: 0.2; transition: opacity 200ms linear");
              __bn.commit();
            }, 5);
            """.trimIndent(),
        )
        rest(800)
        assertEquals(listOf("end"), page.notes.saved)
        main { page.root.destroy() }
    }

    /** JavaScript can be in the middle of an update when a module makes the host commit. */
    @Test fun aCommitInsideJavaScriptTellsTheListenerAfterIt() {
        val page = page(
            OBSERVED + """
            var inside = false;
            function told() { save(inside ? "inside" : "after " + (__bn.localRect(watched).height > before)); }
            function pressed() { inside = true; close(); inside = false; save("end"); }
            __bn.commit();
            var before = __bn.localRect(watched).height;
            """.trimIndent(),
        )
        page.closing = { page.root.fontScaleOverride = 2f }
        main {
            assertTrue(checkNotNull(box(page.root)).performClick())
            // Read in the same turn of the main thread, so that no later commit can have helped.
            assertEquals(listOf("end", "after true"), page.notes.saved)
        }
        rest()
        assertEquals("told once", 2, page.notes.saved.size)
        main { page.root.destroy() }
    }

    @Test fun aButtonInAnOpenLayerClosesAndNoLayerComesBack() {
        for (sheet in listOf(false, true)) {
            val page = page(layer(sheet) + "function pressed() { close(); layer(); save('end'); }")
            val dialog = checkNotNull(if (sheet) page.root.sheetState.dialog else page.root.modalState.dialog)
            press(checkNotNull(dialog.window).decorView)
            assertEquals(listOf("end"), page.notes.saved)
            assertFalse(dialog.isShowing)
            page.assertAllGone()
        }
    }

    /** The commit that opens the layer is the one in which a view of the app closes the root. */
    @Test fun aLayerOfTheClosingCommitDoesNotOpen() {
        for (sheet in listOf(false, true)) {
            val open = layer(sheet).replace("layer();", "")
            val page = page(
                open + """
                var own = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(RESIZED)});
                __bn.style(own, 3, 90, 0);
                __bn.style(own, 4, 20, 0);
                __bn.insert(root, own, null);
                function pressed() { __bn.style(own, 3, 50, 0); layer(); }
                __bn.commit();
                """.trimIndent(),
            )
            onResize = { onResize = null; page.destroy() }
            press(page.root)
            assertNull("the view closed the root", onResize)
            page.assertAllGone()
            assertNull(page.root.pageScrollView.parent)
        }
    }

    @Test fun theOtherRootKeepsItsOpenModal() {
        val two = page(layer(sheet = false) + "function pressed() {}", top = 320)
        val one = page("function pressed() { close(); } __bn.commit();")
        press(one.root)
        one.assertAllGone()
        assertNotNull(two.root.modalState.dialog)
        assertTrue(two.root.modalState.dialog!!.isShowing)
        main { two.root.destroy() }
    }

    private companion object {
        const val RESIZED = "CloseFromInsideResized"
        const val MEASURED = "CloseFromInsideMeasured"
        val BOX = """
            var root = __bn.root(), box = __bn.create(0);
            __bn.style(box, 3, 120, 0);
            __bn.style(box, 4, 80, 0);
            __bn.handlers(box, 1);
            __bn.insert(root, box, null);
            globalThis.__bnDispatch = function (key, type) { if (type === "press") pressed(); return 0; };
            function close() { return __bn.invokeModule("Screen", "close", []); }
            function save(text) { return __bn.invokeModule("Notes", "save", [text]); }

        """.trimIndent()
        /** A box with a text, below the pressed box, whose size JavaScript observes: `told()`. */
        val OBSERVED = """
            var watched = __bn.create(0), text = __bn.create(1);
            __bn.text(text, "Text");
            __bn.insert(watched, text, null);
            __bn.handlers(watched, 512);
            __bn.insert(root, watched, null);
            globalThis.__bnDispatch = function (key, type) {
              if (type === "press") pressed();
              if (type === "layout" && key === 0) told();
              return 0;
            };

        """.trimIndent()
        val GO_ON = """
            function closeAndGoOn() {
              close();
              __bn.style(box, 3, 60, 0);
              __bn.insert(root, __bn.create(0), null);
              __bn.commit();
              setTimeout(function () { save("late timer"); }, 1);
              requestAnimationFrame(function () { save("late frame"); });
              save("after");
            }

        """.trimIndent()

        fun layer(sheet: Boolean) = """
            function layer() {
              var modal = __bn.create(9), inside = __bn.create(0);
              __bn.attr(modal, "open", "true");
              __bn.style(inside, 3, 100, 0);
              __bn.style(inside, 4, 60, 0);
              __bn.handlers(inside, 1);
              __bn.insert(modal, inside, null);
              __bn.insert(root, modal, null);
              if (!$sheet) __bn.showModal(modal);
              __bn.commit();
            }
            layer();

        """.trimIndent()
    }
}
