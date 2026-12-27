package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Android view of the badge is beside the row. In the app it is inside the row (#351, 1.15). */
class LiftedPointerDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    @Test
    fun aTouchOnALiftedChildReachesTheRow() = exercise(drag = false)

    @Test
    fun aDragOnALiftedChildScrollsWithoutClickingTheRow() = exercise(drag = true)

    @Test
    fun anInSlopLiftOutsideTheBadgeClicksTheCommonRow() = exercise(edge = true)

    @Test
    fun aNestedLiftSendsOneStreamToTheCardAndOneClickThroughTheRow() = exercise(mixed = true)

    private fun exercise(drag: Boolean = false, edge: Boolean = false, mixed: Boolean = false) {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val events = mutableListOf<String>()
        val density = activity.resources.displayMetrics.density
        val root = main { BakeNativeRootView(activity) }
        try {
            main {
                val window = FrameLayout(activity)
                activity.setContentView(window)
                window.addView(root, FrameLayout.LayoutParams((220 * density).toInt(), (160 * density).toInt()).apply {
                    leftMargin = (24 * density).toInt()
                    topMargin = (90 * density).toInt()
                })
                root.registerModule("Notes") { _, args -> events.add(args.first().toString()); null }
                root.loadBundle(null, app(drag, mixed).toByteArray(), 220f, 160f)
                root.hydrate()
            }
            instrumentation.waitForIdleSync()
            main {
                val row = checkNotNull(root.transitionSource("row"))
                val child = checkNotNull(root.transitionSource("badge"))
                assertTrue("SETUP: the root is a card", root.left > 0 && root.top > 0 && root.width < activity.window.decorView.width)
                assertTrue("SETUP: the child was lifted", child.parent === row.parent)
                if (mixed) {
                    val card = checkNotNull(root.transitionSource("card"))
                    val wrapper = checkNotNull(root.transitionSource("wrapper"))
                    assertTrue("SETUP: nested lift", child.parent === card && card.parent === wrapper.parent)
                    assertTrue("SETUP: row passes through", BakePointerPassThrough.isPassThrough(row))
                }
                assertTrue("SETUP: the row listens", row.isClickable)
                assertFalse("the badge is not a button", child.isClickable || child.isFocusable)
                assertFalse("no accessibility click", child.hasOnClickListeners())
                val origin = IntArray(2).also(root::getLocationInWindow)
                val at = IntArray(2).also(child::getLocationInWindow)
                val x = at[0] - origin[0] + (if (edge) child.width - 1f else child.width / 2f)
                val y = at[1] - origin[1] + child.height / 2f
                assertTrue("SETUP: hit inside the root", x > 0 && x < root.width && y > 0 && y < root.height)
                fun gesture(cancel: Boolean) {
                    val start = SystemClock.uptimeMillis()
                    fun send(action: Int, dx: Float, dy: Float = 0f) {
                        val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, x + dx, y + dy, 0)
                        try { root.dispatchTouchEvent(event) } finally { event.recycle() }
                    }
                    send(MotionEvent.ACTION_DOWN, 0f)
                    if (edge) {
                        send(MotionEvent.ACTION_UP, 2f)
                        return
                    }
                    if (drag) {
                        val scroll = checkNotNull(root.transitionSource("scroll") as? BakeScroll)
                        assertTrue("SETUP: room to scroll", scroll.canScrollVertically(1))
                        send(MotionEvent.ACTION_MOVE, 0f, -24 * density)
                        send(MotionEvent.ACTION_MOVE, 0f, -52 * density)
                        send(MotionEvent.ACTION_UP, 0f, -52 * density)
                        assertTrue("the list moved", scroll.scrollY > 0)
                        return
                    }
                    send(MotionEvent.ACTION_MOVE, 1f)
                    send(if (cancel) MotionEvent.ACTION_CANCEL else MotionEvent.ACTION_UP, 1f)
                }
                if (!drag && !edge) gesture(true)
                gesture(false)
            }
            instrumentation.waitForIdleSync()
            assertEquals(
                if (edge) listOf("pointerdown", "pointerup", "press on row")
                else if (drag) listOf("pointerdown", "pointercancel")
                else listOf("pointerdown", "pointermove", "pointercancel", "pointerdown", "pointermove", "pointerup", "press"),
                main { events.toList() },
            )
        } finally {
            main {
                root.destroy()
                activity.finish()
            }
        }
    }

    private companion object {
        // Require the badge's key. A touch that leaked through to the row behind it would have the wrong target.
        fun app(drag: Boolean, mixed: Boolean) = """
            var b = __bn, row = b.create(0), badge = b.create(0);
            b.stylesheet("body { margin:0 } #scroll { width:200px; height:140px; overflow:scroll } " +
              "#row { width:120px; height:320px; flex-shrink:0 } " +
              "#badge { position:relative; top:60px; width:40px; height:40px; background-color:red }");
            b.attr(row, "id", "row"); b.attr(badge, "id", "badge");
            b.handlers(row, ${if (mixed) HANDLER_PRESS else HANDLER_POINTER or HANDLER_PRESS});
            b.insert(row, badge, null);
            if ($mixed) {
              var card = b.create(0), wrapper = b.create(0);
              b.attr(card, "id", "card"); b.attr(wrapper, "id", "wrapper");
              b.attr(wrapper, "style", "width:200px; height:140px");
              b.attr(card, "style", "position:relative; width:200px; height:140px");
              b.attr(row, "style", "pointer-events:none");
              b.attr(badge, "style", "pointer-events:auto");
              b.handlers(card, ${HANDLER_POINTER});
              b.insert(card, row, null); b.insert(wrapper, card, null); b.insert(b.root(), wrapper, null);
            } else if ($drag) {
              var scroll = b.create(3);
              b.attr(scroll, "id", "scroll");
              b.insert(scroll, row, null); b.insert(b.root(), scroll, null);
            } else b.insert(b.root(), row, null);
            globalThis.__bnDispatch = function (key, type) {
              if (key === b.key(row) && type === "press") b.invokeModule("Notes", "tell", ["press on row"]);
              else if (type === "press" || type.indexOf("pointer") === 0)
                b.invokeModule("Notes", "tell", [key === b.key(badge) ? type : "wrong target " + type]);
              return 0;
            };
            b.commit();
        """.trimIndent()
    }
}
