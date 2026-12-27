package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeProvider
import android.widget.FrameLayout
import com.bakenative.batch.DecodedA11y
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A text with images in its lines. Its view holds the text and, above it, the views of the images. For everybody else
 * it is one text. The page lies in a card that is offset and smaller than the window.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeTextBoxTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val page = BakeView(activity)
    private val presses = mutableListOf<Pair<Long, String>>()
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { node, type, _, _ -> presses.add(node to type) },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    ).also { it.rootViewProvider = { page } }
    private val views = host.batchRegistry

    init {
        val card = FrameLayout(activity)
        activity.setContentView(card)
        card.addView(page, FrameLayout.LayoutParams(PAGE, PAGE).apply { setMargins(41, 60, 0, 0) })
        page.applyFrame(41, 60, 41 + PAGE, 60 + PAGE)
    }

    private fun view(id: Long): View = checkNotNull(views.lookup(id))

    private fun View.label(): BakeText = (this as ViewGroup).getChildAt(0) as BakeText

    private fun words(value: String) =
        DecodedTextRuns(runs = listOf(DecodedTextRun(text = value, argb = -1, weight = 400, fontSize = 16f, lineHeight = 24f)))

    /** "Paid today" with an image at 40 dp, on the page or in `parent`. */
    private fun mount(parent: Long = 1L, type: Int = TEXT_WITH_IMAGES) = views.commit {
        views.createView(TEXT, HostNodeKind.Text, type)
        views.setFrame(TEXT, 10f, 20f, 200f, 24f)
        views.applyPaint(TEXT, DecodedPaint(bgArgb = -65536, opacity = 1f))
        views.setText(TEXT, words("Paid today"))
        if (type == TEXT_WITH_IMAGES) {
            views.createView(IMAGE, HostNodeKind.Image, 0)
            views.setFrame(IMAGE, 40f, 4f, 16f, 16f)
            views.applyPaint(IMAGE, DecodedPaint(opacity = 1f))
            views.insertChild(TEXT, IMAGE, 0)
        }
        views.insertChild(parent, TEXT, 0)
    }

    private fun tap(x: Float, y: Float) {
        touch(MotionEvent.ACTION_DOWN, x, y)
        touch(MotionEvent.ACTION_UP, x, y)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun touch(action: Int, x: Float, y: Float) {
        val event = MotionEvent.obtain(100, 100, action, x * host.density, y * host.density, 0)
        try { page.dispatchTouchEvent(event) } finally { event.recycle() }
    }

    /** What the core sends when the text gets its first image or loses its last one: a new view for the same node. */
    private fun changeView(getsImage: Boolean) = views.commit {
        if (!getsImage) {
            views.removeChild(TEXT, IMAGE)
            views.releaseView(IMAGE)
        }
        views.removeChild(1L, TEXT)
        views.releaseView(TEXT)
        views.createView(NEW_TEXT, HostNodeKind.Text, if (getsImage) TEXT_WITH_IMAGES else 0)
        views.setFrame(NEW_TEXT, 10f, 20f, 200f, 24f)
        views.applyPaint(NEW_TEXT, DecodedPaint(bgArgb = -65536, opacity = 1f))
        views.setText(NEW_TEXT, words("Paid today"))
        views.setHandlers(NEW_TEXT, TEXT_NODE, HANDLER_PRESS)
        views.setA11y(NEW_TEXT, DecodedA11y(role = 3, label = "Paid today"))
        if (getsImage) {
            views.createView(IMAGE, HostNodeKind.Image, 0)
            views.setFrame(IMAGE, 40f, 4f, 16f, 16f)
            views.insertChild(NEW_TEXT, IMAGE, 0)
        }
        views.insertChild(1L, NEW_TEXT, 0)
    }

    private fun childrenForAccessibility(view: View) = ArrayList<View>().also(view::addChildrenForAccessibility)

    @Suppress("DEPRECATION")
    private fun told(view: View): AccessibilityNodeInfo =
        AccessibilityNodeInfo.obtain().also(view::onInitializeAccessibilityNodeInfo)

    @Test
    fun aTextWithoutAnImageKeepsItsView() {
        mount(type = 0)
        assertEquals(BakeText::class.java, view(TEXT).javaClass)
    }

    @Test
    fun theImagesLieAboveTheTextInTheOrderOfTheCore() {
        mount()
        val box = view(TEXT) as ViewGroup
        views.commit {
            views.createView(SECOND, HostNodeKind.Image, 0)
            views.insertChild(TEXT, SECOND, 0)
        }
        fun children() = (0 until box.childCount).map(box::getChildAt)
        val label = box.label()
        assertEquals(listOf(label, view(SECOND), view(IMAGE)), children())
        // A move counts the images alone, too.
        views.commit { views.insertChild(TEXT, SECOND, 1) }
        assertEquals(listOf(label, view(IMAGE), view(SECOND)), children())
        views.commit { views.setFrame(TEXT, 10f, 20f, 100f, 48f) }
        assertEquals(listOf(0, 0, box.width, box.height), listOf(label.left, label.top, label.right, label.bottom))
        assertEquals((100 * host.density).toInt(), box.width)
    }

    @Test
    fun theTextTakesItsWordsAndTheBoxItsPaint() {
        mount()
        val box = view(TEXT) as BakeView
        val label = box.label()
        val fragment = BakeInlineTextFragment(0f, 0f, 40f, 24f, 0, false, false, 17f, 15f, 4f, 0, 5, 0)
        views.commit {
            views.applyPaint(TEXT, DecodedPaint(bgArgb = -65536, opacity = 0.5f, inlineFragments = arrayListOf(fragment)))
            views.setText(TEXT, words("Paid today"))
            views.setTextInsets(TEXT, 1f, 2f, 3f, 4f, unbroken = false)
        }
        assertEquals("Paid today", label.textValue)
        assertEquals(listOf(fragment), label.inlineFragments)
        assertEquals(listOf("Paid today"), label.inlineRuns.map { it.text })
        assertEquals(4f * host.density, label.insetLeftPx, 0f)
        // The background and the opacity are those of the text and its images together.
        assertEquals(-65536, box.backgroundArgb)
        assertFalse(label.box.hasBg)
        assertEquals(0.5f, box.alpha, 0f)
        assertEquals(1f, label.alpha, 0f)
        views.setOpacityDirect(TEXT, 0.25f)
        assertEquals(0.25f, box.alpha, 0f)
    }

    @Test
    fun aScreenReaderFindsOneTextWithOneName() {
        mount()
        val box = view(TEXT)
        assertTrue(childrenForAccessibility(box).isEmpty())
        assertEquals(listOf(box), childrenForAccessibility(page))
        with(told(box)) {
            assertEquals("android.widget.TextView", className)
            assertEquals("Paid today", text)
            assertEquals("Paid today", contentDescription)
        }
        // The core sends a name when it is not the words alone.
        views.commit { views.setA11y(TEXT, DecodedA11y(role = 3, label = "Paid Visa today", testId = "paid")) }
        with(told(box)) {
            assertEquals("Paid Visa today", contentDescription)
            assertEquals("paid", viewIdResourceName)
        }
        // Without one the host answers with its words, also when they change alone.
        views.commit { views.setA11y(TEXT, DecodedA11y(role = 3, testId = "paid")) }
        views.commit { views.setText(TEXT, words("Paid now")) }
        assertEquals("Paid now", told(box).contentDescription)
    }

    /** `<Text role="heading">` with an image to press: the heading keeps its name. A box around a button gives it away. */
    @Test
    fun aHeadingWithAnImageToPressKeepsItsName() {
        mount()
        views.commit {
            views.setHandlers(IMAGE, IMAGE_NODE, HANDLER_PRESS)
            views.setA11y(TEXT, DecodedA11y(role = 0, headingLevel = 2, label = "Paid Visa today"))
        }
        with(told(view(TEXT))) {
            assertEquals("Paid Visa today", contentDescription)
            assertTrue(isHeading)
        }
    }

    @Test
    fun aPressedImageIsAStopInsideTheText() {
        mount()
        val box = view(TEXT)
        host.setCustomPayload(
            box, 0,
            """{"children":[{"role":"text","name":"Paid","rect":[0,0,40,24]},{"role":"img","name":"Visa","rect":[40,4,16,16]}]}""",
        )
        val provider = checkNotNull(box.accessibilityNodeProvider)
        val parent = checkNotNull(provider.createAccessibilityNodeInfo(AccessibilityNodeProvider.HOST_VIEW_ID))
        assertEquals(1, parent.childCount)
        val image = checkNotNull(provider.createAccessibilityNodeInfo(0))
        assertEquals("Visa", image.text)
        assertEquals("android.widget.ImageView", image.className)
        host.setCustomPayload(box, 0, "")
        assertNull(box.accessibilityNodeProvider)
    }

    @Test
    fun aTouchFindsTheImageAndThenTheTextButNothingBehindThem() {
        views.commit {
            views.createView(BEHIND, HostNodeKind.View, 0)
            views.setFrame(BEHIND, 0f, 0f, 300f, 100f)
            views.applyPaint(BEHIND, DecodedPaint(opacity = 1f))
            views.setHandlers(BEHIND, BEHIND_NODE, HANDLER_PRESS)
            views.insertChild(1L, BEHIND, 0)
        }
        mount()
        views.commit { views.insertChild(1L, TEXT, 1) }
        val (imageX, wordX, y) = Triple(10f + 48f, 10f + 8f, 20f + 12f)

        // Neither listens: they still cover what is behind.
        tap(imageX, y)
        tap(wordX, y)
        assertEquals(emptyList<Pair<Long, String>>(), presses)

        // A link in the line: the text hears a press on its image, and the core finds the link.
        views.commit { views.setHandlers(TEXT, TEXT_NODE, HANDLER_PRESS) }
        tap(imageX, y)
        tap(wordX, y)
        assertEquals(listOf(TEXT_NODE to "press", TEXT_NODE to "press"), presses)

        presses.clear()
        views.commit { views.setHandlers(IMAGE, IMAGE_NODE, HANDLER_PRESS) }
        tap(imageX, y)
        assertEquals(listOf(IMAGE_NODE to "press"), presses)
    }

    /** `pointer-events: none` on the text and `auto` on the image. */
    @Test
    fun aTextThatTakesNoTouchesLetsThemThroughBesideItsImage() {
        views.commit {
            views.createView(BEHIND, HostNodeKind.View, 0)
            views.setFrame(BEHIND, 0f, 0f, 300f, 100f)
            views.applyPaint(BEHIND, DecodedPaint(opacity = 1f))
            views.setHandlers(BEHIND, BEHIND_NODE, HANDLER_PRESS)
            views.insertChild(1L, BEHIND, 0)
        }
        mount()
        views.commit {
            views.insertChild(1L, TEXT, 1)
            views.applyPaint(TEXT, DecodedPaint(opacity = 1f, borderCurve = PASSES_POINTER))
            views.setHandlers(IMAGE, IMAGE_NODE, HANDLER_PRESS)
        }
        tap(18f, 32f)
        tap(58f, 32f)
        assertEquals(listOf(BEHIND_NODE to "press", IMAGE_NODE to "press"), presses)
    }

    /** What the core sends when the last image leaves a text, in a row that the list keeps for later rows. */
    @Test
    fun aTextThatLosesItsImageLeavesNothingOfItsOldViewInAListRow() {
        views.commit {
            views.createView(LIST, HostNodeKind.List, 0)
            views.setFrame(LIST, 0f, 0f, 300f, 100f)
            views.createView(ROW, HostNodeKind.View, 0)
            views.insertChild(LIST, ROW, 0)
            views.insertChild(1L, LIST, 0)
        }
        mount(parent = ROW)
        views.commit { views.setHandlers(TEXT, TEXT_NODE, HANDLER_PRESS) }
        val old = view(TEXT)
        val label = old.label()
        val image = view(IMAGE)
        views.commit {
            views.removeChild(TEXT, IMAGE)
            views.releaseView(IMAGE)
            views.removeChild(ROW, TEXT)
            views.releaseView(TEXT)
            views.createView(NEW_TEXT, HostNodeKind.Text, 0)
            views.insertChild(ROW, NEW_TEXT, 0)
            views.setHandlers(NEW_TEXT, TEXT_NODE, HANDLER_PRESS)
        }
        assertNull(views.lookup(TEXT))
        assertNull(old.parent)
        assertNull(image.parent)
        assertNull(host.viewNodePtrs[old])
        assertNull(label.measuredLines)
        assertNull(label.directLine)
        val row = view(ROW) as ViewGroup
        assertEquals(1, row.childCount)
        assertSame(view(NEW_TEXT), row.getChildAt(0))
        assertSame(view(NEW_TEXT), host.nodeViews[TEXT_NODE and BakeViewHost.NODE_KEY_MASK]?.get())
    }

    /**
     * The new view hears nothing of the touch that began on the old one. The app gets no second press, and the next
     * touch is as any other. (In Chromium the first one is a click, for the element stays the same.)
     */
    @Test
    fun aTextThatChangesItsViewUnderAFingerHearsTheNextPress() {
        for (getsImage in listOf(true, false)) {
            mount(type = if (getsImage) 0 else TEXT_WITH_IMAGES)
            views.commit { views.setHandlers(TEXT, TEXT_NODE, HANDLER_PRESS) }
            touch(MotionEvent.ACTION_DOWN, 18f, 32f)
            changeView(getsImage)
            touch(MotionEvent.ACTION_UP, 18f, 32f)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("gets an image: $getsImage, $presses", presses.size <= 1)
            presses.clear()
            tap(18f, 32f)
            assertEquals("gets an image: $getsImage", listOf(TEXT_NODE to "press"), presses)
            presses.clear()
            views.commit {
                views.removeChild(1L, NEW_TEXT)
                views.releaseView(NEW_TEXT)
                if (getsImage) views.releaseView(IMAGE)
            }
        }
    }

    @Test
    fun aTextThatChangesItsViewUnderAScreenReaderIsStillOneStop() {
        val manager = activity.getSystemService(AccessibilityManager::class.java)
        shadowOf(manager).setEnabled(true)
        shadowOf(manager).setTouchExplorationEnabled(true)
        for (getsImage in listOf(true, false)) {
            mount(type = if (getsImage) 0 else TEXT_WITH_IMAGES)
            val old = view(TEXT)
            assertTrue(old.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null))
            assertTrue(old.isAccessibilityFocused)
            changeView(getsImage)
            val new = view(NEW_TEXT)
            assertFalse(old.isAccessibilityFocused)
            assertNull(old.parent)
            assertEquals(listOf(new), childrenForAccessibility(page))
            assertEquals("Paid today", told(new).contentDescription)
            assertTrue(new.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null))
            assertTrue(new.isAccessibilityFocused)
            views.commit {
                views.removeChild(1L, NEW_TEXT)
                views.releaseView(NEW_TEXT)
                if (getsImage) views.releaseView(IMAGE)
            }
        }
    }

    /** `aria-hidden` hides the box and its label. The role `none` leaves the words, and no action of the text. */
    @Test
    fun aTextWithAnImageIsHiddenOrWithoutARoleLikeOneWithoutAnImage() {
        // The root of a page holds the focus. Else the text takes it, and a view with the focus says so.
        page.isFocusableInTouchMode = true
        assertTrue(page.requestFocus())
        for (type in listOf(0, TEXT_WITH_IMAGES)) {
            mount(type = type)
            val text = view(TEXT)
            views.commit {
                views.setHandlers(TEXT, TEXT_NODE, HANDLER_PRESS)
                views.setA11y(TEXT, DecodedA11y(role = 3, flags = A11Y_HIDDEN, label = "Paid today"))
            }
            assertEquals("$type", View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, text.importantForAccessibility)
            assertFalse("$type", text.isImportantForAccessibility)
            assertFalse("$type", checkNotNull(text.bakeText).isImportantForAccessibility)
            assertEquals("$type", emptyList<View>(), childrenForAccessibility(page))
            views.commit { views.setA11y(TEXT, DecodedA11y(role = 0, label = "Paid today")) }
            assertEquals("$type", listOf(text), childrenForAccessibility(page))
            assertFalse("$type", text.isFocused)
            with(text.createAccessibilityNodeInfo()) {
                assertEquals("$type", "Paid today", contentDescription)
                assertFalse("$type", isClickable)
                assertFalse("$type", isFocusable)
            }
            views.commit {
                views.removeChild(1L, TEXT)
                views.releaseView(TEXT)
                if (type != 0) views.releaseView(IMAGE)
            }
        }
    }

    private companion object {
        /** `CUSTOM_TYPE_TEXT_WITH_IMAGES` as the core sends it. */
        const val TEXT_WITH_IMAGES = 19
        const val PAGE = 600
        const val PASSES_POINTER = 8
        const val TEXT = 2L
        const val IMAGE = 3L
        const val SECOND = 4L
        const val BEHIND = 5L
        const val LIST = 6L
        const val ROW = 7L
        const val NEW_TEXT = 8L
        const val TEXT_NODE = 102L
        const val IMAGE_NODE = 103L
        const val BEHIND_NODE = 105L
    }
}
