package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A page goes away while its pictures still load, its Modal is open and an exit runs. JavaScript keeps all handles, and
 * the memory is trimmed (#547). The root is smaller than the window and not at its corner. It counts no nodes: only
 * `RemovedPageTests` on iOS sees that they are freed in the end. Needs the JNI libraries.
 */
class RemovedPageDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val pictures = HeldPictures()
    private val told = ArrayList<String>()
    private lateinit var root: BakeNativeRootView

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private fun rest(ms: Long = 300) {
        SystemClock.sleep(ms)
        instrumentation.waitForIdleSync()
    }

    private fun waitFor(what: String, done: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 10_000
        while (!main(done)) {
            assertTrue("not within 10 seconds: $what", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(10)
        }
    }

    private fun views(view: View = root): List<View> =
        listOf(view) + ((view as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { views(g.getChildAt(it)) } } ?: emptyList())

    /** What the root shows. A Modal has a window of its own. */
    private fun picture(): Bitmap = main {
        Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888).also { root.draw(Canvas(it)) }
    }

    private fun send(what: String) = main { root.sendEvent(what) }

    @After
    fun finish() {
        pictures.close()
        main {
            if (::root.isInitialized) root.destroy()
            activity.finish()
        }
    }

    @Test
    fun aPageThatIsRemovedInTheMiddleOfItAllLeavesNothing() {
        main {
            val window = FrameLayout(activity)
            activity.setContentView(window)
            val dp = activity.resources.displayMetrics.density
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            root = BakeNativeRootView(activity)
            window.addView(root, size)
            root.registerModule("Notes") { _, args -> told += args.first().toString(); null }
            root.loadBundle(null, app(pictures.address).toByteArray(), 280f, 300f)
            root.hydrate()
        }
        rest()
        val empty = picture()

        // The second time the handles of the first page are gone, and other pictures load.
        for (round in 1..2) {
            send("open")
            waitFor("four pictures that load") { pictures.waiting.size >= 4 }
            rest()
            val dialog = main { checkNotNull(root.modalState.dialog) }
            assertTrue("SETUP: the Modal is open", main { dialog.isShowing })
            assertTrue("SETUP: rows with pictures", main { views().count { it is BakeImageView } } >= 4)
            assertFalse("SETUP: the page is seen", picture().sameAs(empty))

            send("leave")
            rest(100)
            send("remove")
            main { root.onTrimMemory() }
            pictures.answer()
            rest()
            main { root.onTrimMemory() }
            rest()
            assertTrue("round $round: nothing of the page is drawn", picture().sameAs(empty))
            assertEquals(0, main { views().count { it is BakeImageView || it is BakeRecyclerList } })
            assertFalse(main { dialog.isShowing })
            assertNull(main { root.modalState.dialog })

            // JavaScript still has every handle, and uses it.
            send("use")
            rest()
            assertEquals("round $round", List(round) { "0 0" }, main { told.toList() })
            assertTrue("round $round: a write shows nothing", picture().sameAs(empty))

            send("forget")
            main { root.onTrimMemory() }
            rest()
        }
        assertNotNull("the root is still alive", main { root.takeIf { it.nativeHandle != 0L } })
    }

    /** A server on the device that answers no request before [answer]. */
    private class HeldPictures {
        private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val waiting = LinkedBlockingQueue<Socket>()
        val address = "http://127.0.0.1:${server.localPort}"
        @Volatile private var open = false
        private val png = ByteArrayOutputStream().also { out ->
            Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
                .compress(Bitmap.CompressFormat.PNG, 100, out)
        }.toByteArray()

        init {
            thread(isDaemon = true) {
                while (true) {
                    val socket = runCatching { server.accept() }.getOrNull() ?: break
                    waiting += socket
                    if (open) send()
                }
            }
        }

        /** Also what is asked for in the next half second: four load at a time, and the others stand behind them. */
        fun answer() {
            open = true
            send()
            SystemClock.sleep(500)
            open = false
            send()
        }

        private fun send() {
            while (true) {
                val socket = waiting.poll() ?: return
                runCatching {
                    socket.use {
                        val lines = it.getInputStream().bufferedReader()
                        while (!lines.readLine().isNullOrEmpty()) Unit
                        val head = "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: ${png.size}\r\nConnection: close\r\n\r\n"
                        it.getOutputStream().apply { write(head.toByteArray()); write(png); flush() }
                    }
                }
            }
        }

        fun close() {
            server.close()
            while (true) (waiting.poll() ?: break).close()
        }
    }

    private companion object {
        /** A `List` (4) with a picture (2) in each row, and a `Modal` (9) with one. */
        fun app(address: String) = """
            var b = __bn, root = b.root(), page = null, held = [], slots = [], images = [], modal, times = 0;
            function make(tag, parent, style) {
              var node = b.create(tag);
              b.attr(node, "style", style);
              if (parent) b.insert(parent, node, null);
              held.push(node);
              return node;
            }
            function picture(name) { return "$address/" + times + "-" + name + ".png"; }
            function open() {
              times++;
              slots = [];
              images = [];
              page = make(0, null, "width: 280px; height: 300px; background-color: #0a84ff");
              var list = make(4, page, "width: 200px; height: 200px; background-color: #ffcc00");
              b.style(list, 110, 40, 0);
              b.style(list, 111, 48, 0);
              b.handlers(list, 2);
              for (var i = 0; i < 10; i++) {
                slots.push(make(0, list, "width: 200px; height: 48px"));
                images.push(make(2, slots[i], "width: 40px; height: 40px"));
              }
              modal = make(9, page, "opacity: 1; transition: opacity 2s linear");
              b.attr(modal, "open", "true");
              b.image(make(2, modal, "width: 60px; height: 60px"), picture("modal"));
              b.insert(root, page, null);
              b.showModal(modal);
              b.commit();
            }
            function leave() {
              b.attr(modal, "style", "opacity: 0; transition: opacity 2s linear");
              b.attr(page, "style", "width: 280px; height: 300px; background-color: #0a84ff; opacity: 0; transition: opacity 2s linear");
              b.commit();
            }
            function use() {
              var width = 0, height = 0;
              held.forEach(function (node, i) {
                b.attr(node, "style", "width: 90px; height: 90px; background-color: #ff0000");
                b.image(node, picture("late" + i));
                b.insert(root, node, null);
                var box = b.rect(node);
                width += box.width;
                height += box.height;
              });
              b.commit();
              b.invokeModule("Notes", "tell", [width + " " + height]);
            }
            globalThis.__bnDispatch = function (key, type, payload) {
              if (type !== "bind") return 0;
              var slot = Math.floor(payload / 16777216);
              b.image(images[slot], picture(payload - slot * 16777216));
              b.commit();
              return 0;
            };
            globalThis.__bnHostEvent = function (name) {
              if (name === "open") open();
              else if (name === "leave") leave();
              else if (name === "remove") { b.remove(root, page); b.commit(); }
              else if (name === "use") use();
              else if (name === "forget") { held = []; slots = []; images = []; page = modal = null; b.commit(); }
            };
            b.commit();
        """.trimIndent()
    }
}
