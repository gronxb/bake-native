package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * The buttons of the navigation bar as the system draws them, for an app from `targetSdk` 35 on. There Android itself
 * makes them dark when the window begins light, and that wins over what the window asks for later. Only the system
 * knows the result, so each test reads it there. The root is smaller than the window and not at its corner.
 * Needs the JNI libraries.
 */
class NavigationButtonsDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var parent: FrameLayout

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    @Before fun openALightWindow() {
        assumeTrue("before Android 15 the system never chooses the buttons itself", Build.VERSION.SDK_INT >= 35)
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            activity.window.setBackgroundDrawable(ColorDrawable(Color.WHITE))
            parent = FrameLayout(activity)
            activity.setContentView(parent)
        }
        val target = activity.applicationInfo.targetSdkVersion
        assertTrue("SETUP: the test app has targetSdk $target, Android does this from 35 on", target >= 35)
        assertEquals("SETUP: Android makes the buttons of a light window dark", DARK_BUTTONS, buttons(DARK_BUTTONS))
        var asked = 0
        main { asked = appearance() }
        assertEquals("SETUP: by its own flag", FORCED, asked and FORCED)
    }

    @After fun finish() {
        if (::activity.isInitialized) main { activity.finish() }
    }

    private fun appearance(): Int = checkNotNull(activity.window.insetsController).systemBarsAppearance

    /** What the system gives its navigation bar for the window in front. It gets three seconds to become [expected]. */
    private fun buttons(expected: String): String {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val end = SystemClock.uptimeMillis() + 3000
        while (true) {
            val dump = instrumentation.uiAutomation.executeShellCommand("dumpsys window")
            val text = ParcelFileDescriptor.AutoCloseInputStream(dump).bufferedReader().use { it.readText() }
            // Without any flag the line is missing.
            val flags = Regex("mLastAppearance=(.*)").find(text)?.groupValues?.get(1).orEmpty()
            val seen = if (Regex("\\bLIGHT_NAVIGATION_BARS\\b").containsMatchIn(flags)) DARK_BUTTONS else WHITE_BUTTONS
            if (seen == expected || SystemClock.uptimeMillis() > end) return seen
            SystemClock.sleep(100)
        }
    }

    private fun size(): FrameLayout.LayoutParams {
        val density = activity.resources.displayMetrics.density
        return FrameLayout.LayoutParams((280 * density).toInt(), (160 * density).toInt()).apply {
            leftMargin = (24 * density).toInt()
            topMargin = (120 * density).toInt()
        }
    }

    /** A root whose page has the colours that a test gives it. */
    private fun rootWithoutAPage(coloursWindow: Boolean): BakeNativeRootView {
        lateinit var root: BakeNativeRootView
        main {
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.syncsHostWindowChrome = coloursWindow
            parent.addView(root, size())
        }
        instrumentation.waitForIdleSync()
        return root
    }

    /** The app starts with a page of this style, and with a box of the style [inside] that fills it. */
    private fun aFirstPageHasWhiteButtons(style: String, inside: String? = null) {
        lateinit var root: BakeNativeRootView
        main {
            root = BakeNativeRootView(activity)
            root.syncsHostWindowChrome = true
            parent.addView(root, size())
            val script = """
                function box(parent, style) {
                    var made = __bn.create(0);
                    __bn.attr(made, "style", "width: 280px; height: 160px; flex-shrink: 0; " + style);
                    __bn.insert(parent, made, null);
                    return made;
                }
                var page = box(__bn.root(), "$style");
                ${if (inside == null) "" else "box(page, \"$inside\");"}
                __bn.commit();
            """.trimIndent()
            root.loadBundle(null, script.toByteArray(), 280f, 160f)
            root.hydrate()
        }
        val seen = buttons(WHITE_BUTTONS)
        var window: Int? = null
        main {
            window = (activity.window.decorView.background as? ColorDrawable)?.color
            root.destroy()
        }
        assertEquals("SETUP: the window has the colour of the page", DARK, window)
        assertEquals(WHITE_BUTTONS, seen)
    }

    private fun show(root: BakeNativeRootView, page: Int) = main { root.syncSystemBarsToPageBackground(page) }

    @Test fun theButtonsFollowAPageThatChangesBetweenLightAndDark() {
        val root = rootWithoutAPage(coloursWindow = true)
        val steps = listOf(DARK to WHITE_BUTTONS, Color.WHITE to DARK_BUTTONS, DARK to WHITE_BUTTONS)
        val seen = steps.map { (page, expected) ->
            show(root, page)
            buttons(expected)
        }
        main(root::destroy)
        assertEquals(steps.map { it.second }, seen)
    }

    @Test fun anAppThatStartsDarkHasWhiteButtons() = aFirstPageHasWhiteButtons("background-color: $DARK_CSS")

    /** A gradient has no colour for the bars, so the box behind it gives it. */
    @Test fun soHasAPageWithAGradientInADarkBox() = aFirstPageHasWhiteButtons(
        "background-color: $DARK_CSS",
        inside = "background-image: linear-gradient(to bottom, #202030, #101014)",
    )

    /** A colour that fades sends a new one in each frame. The window keeps its one drawable for all of them. */
    @Test fun aPageThatFadesToDarkEndsWithWhiteButtons() {
        val root = rootWithoutAPage(coloursWindow = true)
        val drawables = List(FRAMES) { frame ->
            val grey = 255 - (255 - 16) * (frame + 1) / FRAMES
            var used: Any? = null
            main {
                root.syncSystemBarsToPageBackground(Color.rgb(grey, grey, grey))
                used = activity.window.decorView.background
            }
            used
        }
        val seen = buttons(WHITE_BUTTONS)
        main(root::destroy)
        assertEquals("drawables of the window", 1, drawables.toSet().size)
        assertEquals(WHITE_BUTTONS, seen)
    }

    /** Android fades a window in by the alpha of its background. */
    @Test fun aWindowThatFadesInKeepsItsAlphaAndHasWhiteButtons() {
        val background = ColorDrawable(Color.WHITE)
        main {
            activity.window.decorView.background = background
            background.alpha = 0
        }
        val root = rootWithoutAPage(coloursWindow = true)
        show(root, DARK)
        val seen = buttons(WHITE_BUTTONS)
        var used: Any? = null
        var alpha = -1
        main {
            used = activity.window.decorView.background
            alpha = background.alpha
            root.destroy()
        }
        assertSame(background, used)
        assertEquals("alpha", 0, alpha)
        assertEquals(WHITE_BUTTONS, seen)
    }

    @Test fun aModalHasTheButtonsOfThePageBehindIt() {
        val seen = listOf(true to WHITE_BUTTONS, false to DARK_BUTTONS).map { (coloursWindow, expected) ->
            val root = rootWithoutAPage(coloursWindow)
            show(root, DARK)
            var open = false
            main {
                val panel = BakeModalView(activity)
                panel.applyFrame(0, 0, root.width, root.height)
                root.presentOrUpdateModalDialog(panel, 0)
                open = root.modalState.dialog?.isShowing == true
            }
            val buttons = buttons(expected)
            main {
                root.dismissModalDialog(clearNativeViewport = false)
                root.destroy()
                parent.removeAllViews()
            }
            assertTrue("SETUP: the modal is open", open)
            buttons
        }
        assertEquals("over a dark page that colours the window, over one in a light window of the host", listOf(WHITE_BUTTONS, DARK_BUTTONS), seen)
    }

    @Test fun anEmbeddedRootLeavesTheButtonsToTheHost() {
        var before = 0
        var after = 0
        main { before = appearance() }
        val root = rootWithoutAPage(coloursWindow = false)
        show(root, DARK)
        val seen = buttons(DARK_BUTTONS)
        main {
            after = appearance()
            root.destroy()
        }
        assertEquals(DARK_BUTTONS, seen)
        assertEquals("what the window asks for", before, after)
    }

    @Test fun theHostGetsItsButtonsBack() {
        val root = rootWithoutAPage(coloursWindow = true)
        show(root, DARK)
        val during = buttons(WHITE_BUTTONS)
        main { root.syncsHostWindowChrome = false }
        val after = buttons(DARK_BUTTONS)
        main(root::destroy)
        assertEquals("during, after", listOf(WHITE_BUTTONS, DARK_BUTTONS), listOf(during, after))
    }

    private companion object {
        const val DARK_CSS = "#101014"
        val DARK = Color.parseColor(DARK_CSS)
        const val WHITE_BUTTONS = "white"
        const val DARK_BUTTONS = "dark"
        const val FRAMES = 20

        /** Android's `APPEARANCE_FORCE_LIGHT_NAVIGATION_BARS`, which is not in the SDK. */
        const val FORCED = 1 shl 9
    }
}
