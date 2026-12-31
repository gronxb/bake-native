package com.bakenative

import android.app.Dialog
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** The part of the core that lays the page out again for a new size, and that knows how far each view scrolls. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowRootWithForm : ShadowViewGroup() {
    @Implementation
    fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        committing = true
        try {
            layOut?.invoke(hDp)
        } finally {
            committing = false
        }
        return null
    }

    @Implementation
    fun nativeScrollLimit(handle: Long, nodePtr: Long, horizontal: Boolean): Float =
        if (horizontal) 0f else limits[nodePtr]?.invoke() ?: 0f

    @Implementation
    fun nativeSetScrollOffset(handle: Long, nodePtr: Long, x: Float, y: Float) {
        // Rust holds the document for the whole commit.
        check(!committing) { "a scroll offset inside a commit" }
        offsets += nodePtr to y
    }

    companion object {
        private var committing = false
        var layOut: ((heightDp: Float) -> Unit)? = null
        val limits = mutableMapOf<Long, () -> Float>()
        val offsets = mutableListOf<Pair<Long, Float>>()

        fun reset() {
            committing = false
            layOut = null
            limits.clear()
            offsets.clear()
        }
    }
}

/**
 * The keyboard makes the window shorter (`adjustResize`, not edge-to-edge) while a field in a plain `<ScrollView>`
 * has the focus. One dp is one pixel. The root is offset and smaller than its window.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = WINDOW_400_BY_800,
    shadows = [ShadowRootWithForm::class],
    instrumentedPackages = ["com.bakenative"],
)
class FocusedFieldResizeTest {
    private val controller = visibleActivity()
    private val activity = controller.get()
    private lateinit var root: BakeNativeRootView
    private var dialog: Dialog? = null
    private val scroll get() = if (ofPage) root.pageScrollView else view(SCROLL) as BakeScroll
    private var ofPage = false
    private val inner get() = view(INNER) as BakeScroll
    private val field get() = view(FIELD) as BakeTextInput

    /** The height of the field on a shorter page. */
    private var shorter = 40f

    private fun view(id: Long) = root.host.batchRegistry.lookup(id)!!

    /** The field at [top] of a page of 1200. With [innerTop] it is inside a scroll view of 200 by itself. */
    private fun show(
        top: Int,
        height: Int = 40,
        innerTop: Int? = null,
        inDialog: Boolean = false,
        ofPage: Boolean = false,
        multiline: Boolean = height > 40,
    ) {
        this.ofPage = ofPage
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        shorter = height.toFloat()
        val views = root.host.batchRegistry
        views.commit {
            views.createView(SCROLL, HostNodeKind.ScrollView, 0)
            views.createView(CONTENT, HostNodeKind.View, 0)
            views.createView(FIELD, HostNodeKind.TextInput, 0)
            views.insertChild(1L, SCROLL, 0)
            views.insertChild(if (ofPage) 1L else SCROLL, CONTENT, 0)
            if (innerTop == null) {
                views.insertChild(CONTENT, FIELD, 0)
            } else {
                views.createView(INNER, HostNodeKind.ScrollView, 0)
                views.createView(INNER_CONTENT, HostNodeKind.View, 0)
                views.insertChild(CONTENT, INNER, 0)
                views.insertChild(INNER, INNER_CONTENT, 0)
                views.insertChild(INNER_CONTENT, FIELD, 0)
                views.setHandlers(INNER, INNER, 0)
            }
            views.setHandlers(SCROLL, SCROLL, 0)
        }
        field.applyEditMode(multiline, readOnly = false)
        ShadowRootWithForm.limits[SCROLL] = { maxOf(PAGE - scroll.height, 0).toFloat() }
        ShadowRootWithForm.limits[INNER] = { (INNER_PAGE - INNER_BOX).toFloat() }
        ShadowRootWithForm.layOut = { heightDp ->
            views.commit {
                views.setFrame(SCROLL, 0f, 0f, WIDTH.toFloat(), heightDp)
                views.setFrame(CONTENT, 0f, 0f, WIDTH.toFloat(), PAGE.toFloat())
                if (innerTop != null) {
                    views.setFrame(INNER, 0f, innerTop.toFloat(), WIDTH.toFloat(), INNER_BOX.toFloat())
                    views.setFrame(INNER_CONTENT, 0f, 0f, WIDTH.toFloat(), INNER_PAGE.toFloat())
                }
                views.setFrame(FIELD, 0f, top.toFloat(), WIDTH.toFloat(), if (heightDp < BEFORE) shorter else height.toFloat())
            }
        }
        val slot = FrameLayout(activity)
        slot.addView(root, FrameLayout.LayoutParams(WIDTH, BEFORE).apply { leftMargin = 30; topMargin = 60 })
        if (inDialog) {
            dialog = Dialog(activity).apply { setContentView(slot, ViewGroup.LayoutParams(380, 700)); show() }
        } else {
            activity.setContentView(slot)
        }
        rest()
        assertEquals("the page fills the root", BEFORE, scroll.height)
        field.requestFocus()
        rest()
        assertTrue("the field has the focus", field.isFocused)
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idle()

    /** The user scrolls. */
    private fun BakeScroll.moveTo(y: Int) {
        scrollToDp(0f, y.toFloat(), animated = false)
        rest()
        assertEquals("the scroll position of the test", y, scrollY)
        ShadowRootWithForm.offsets.clear()
    }

    /** Gives the root a new height. Returns the scroll positions of the page when each frame is drawn. */
    private fun resize(height: Int): List<Int> {
        val frames = mutableListOf<Int>()
        val draw = ViewTreeObserver.OnPreDrawListener { frames += scroll.scrollY; true }
        root.viewTreeObserver.addOnPreDrawListener(draw)
        root.layoutParams = root.layoutParams.apply { this.height = height }
        rest()
        root.viewTreeObserver.removeOnPreDrawListener(draw)
        assertEquals("the page has the new height", height, scroll.height)
        assertTrue("a frame was drawn", frames.isNotEmpty())
        return frames.distinct()
    }

    /** Where the caret's line is in the root. */
    private fun caret(): IntRange {
        val line = field.layout.getLineForOffset(field.selectionEnd)
        val rect = Rect(0, field.layout.getLineTop(line), 1, field.layout.getLineBottom(line))
        rect.offset(0, field.extendedPaddingTop)
        root.offsetDescendantRectToMyCoords(field, rect)
        return rect.top..rect.bottom
    }

    private fun assertCaretIsVisible(height: Int) =
        caret().let { assertTrue("the caret at $it, the root is $height high", it.first >= 0 && it.last <= height) }

    @After
    fun tearDown() {
        ShadowRootWithForm.reset()
        dialog?.dismiss()
        if (::root.isInitialized) {
            root.nativeHandle = 0L
            root.destroy()
        }
        controller.pause().stop().destroy()
    }

    @Test
    fun aVisibleFieldStaysVisibleWithTheSmallestScrollInTheSameFrame() {
        show(top = 350)
        ShadowRootWithForm.offsets.clear()
        assertEquals("each drawn frame", listOf(350 + 40 - AFTER), resize(AFTER))
        assertEquals("the core knows it, once", listOf(SCROLL to 130f), ShadowRootWithForm.offsets)
    }

    @Test
    fun aFieldThatStaysVisibleByItselfMovesNothing() {
        show(top = 100)
        assertEquals(listOf(0), resize(AFTER))
    }

    @Test
    fun aFieldThatWasScrolledAwayMovesNothing() {
        for (away in listOf(500, 0)) {
            show(top = if (away == 0) 900 else 100)
            scroll.moveTo(away)
            assertEquals("scrolled to $away", listOf(away), resize(AFTER))
            root.nativeHandle = 0L
            root.destroy()
        }
    }

    /** Android asks for the caret after the text was laid out again. That is no reason to scroll back. */
    @Test
    fun aFieldThatWasScrolledAwayAndGetsAnotherHeightMovesNothing() {
        show(top = 100)
        shorter = 30f
        scroll.moveTo(500)
        assertEquals(listOf(500), resize(AFTER))
        assertEquals(30, field.height)
    }

    /** The page scrolls by itself, without a scroll view in it. */
    @Test
    fun aFieldOfAPageThatScrollsStaysVisible() {
        show(top = 350, ofPage = true)
        assertEquals("each drawn frame", listOf(130), resize(AFTER))
    }

    @Test
    fun nothingScrollsBackWhenTheKeyboardCloses() {
        show(top = 350)
        resize(AFTER)
        assertEquals(listOf(130), resize(BEFORE))
    }

    /** The field is taller than what the keyboard leaves, so its caret counts. */
    @Test
    fun theCaretOfATallFieldStaysVisible() {
        show(top = 20, height = 460)
        field.setText((1..12).joinToString("\n") { "line $it" })
        field.setSelection(field.text.length)
        rest()
        scroll.moveTo(0)
        assertCaretIsVisible(BEFORE)
        val covered = caret().last
        assertTrue("the keyboard would cover the caret at $covered", covered > SMALL)
        assertEquals("only as far as needed", listOf(covered - SMALL), resize(SMALL))
        assertCaretIsVisible(SMALL)
    }

    @Test
    fun aFieldInANestedScrollViewStaysVisible() {
        show(top = 400, innerTop = 280)
        inner.moveTo(300)
        // The field is at 280 + 400 - 300 = 380 of the page.
        assertEquals("each drawn frame of the page", listOf(380 + 40 - AFTER), resize(AFTER))
        assertEquals("the inner view shows the field already", 300, inner.scrollY)
    }

    /** By its place alone the field would be on the page. The inner scroll view hides it. */
    @Test
    fun aFieldThatANestedScrollViewHidesMovesNothing() {
        show(top = 260, innerTop = 160)
        inner.moveTo(0)
        assertEquals(listOf(0), resize(AFTER))
        assertEquals(0, inner.scrollY)
    }

    @Test
    fun aFieldInADialogOfTheHostStaysVisible() {
        show(top = 350, inDialog = true)
        assertEquals(listOf(130), resize(AFTER))
    }

    /** As in a browser. The field touches the end of the page, and its line is higher than the field. */
    @Test
    fun theFocusOfAVisibleFieldMovesNothing() {
        show(top = BEFORE - 20, height = 20)
        assertEquals(0, scroll.scrollY)
        field.append("a")
        rest()
        assertEquals("typing", 0, scroll.scrollY)
    }

    @Test
    fun theFocusBringsTheCaretIntoView() {
        show(top = 900, height = 100)
        assertTrue("the page scrolled", scroll.scrollY > 0)
        assertCaretIsVisible(BEFORE)
    }

    @Test
    fun typingBringsTheCaretIntoView() {
        // High enough for its line: in a lower field the caret's line is cut off in any place of the page.
        show(top = 100, height = 60, multiline = false)
        val spare = 60 - field.extendedPaddingTop - field.extendedPaddingBottom - field.layout.height
        assertTrue("the line fits, $spare to spare", spare >= 0)
        resize(AFTER)
        scroll.moveTo(500)
        field.append("a")
        rest()
        // Android centers the line and asks for it with the padding above it.
        assertEquals("only as far as needed", 100 + spare / 2, scroll.scrollY)
        assertEquals("the field's own scroll", 0, field.scrollY)
        assertCaretIsVisible(AFTER)
    }

    /** `KeyboardAwareScrollView` with `bottomOffset={24}`. Its own scroll is the only one, and it starts where the user was. */
    @Test
    fun aKeyboardAwareScrollViewScrollsOnce() {
        show(top = 350)
        root.host.batchRegistry.commit { root.host.batchRegistry.setHandlers(SCROLL, SCROLL, HANDLER_KEYBOARD_SCROLL) }
        ShadowRootWithForm.offsets.clear()
        assertEquals("the host leaves it alone", listOf(0), resize(AFTER))
        root.host.batchRegistry.commit { root.host.batchRegistry.setScrollTo(SCROLL, 0f, 350f + 40 + 24 - AFTER, false) }
        rest()
        assertEquals("one scroll", listOf(SCROLL to 154f), ShadowRootWithForm.offsets)
    }

    /** The app sets the value, so the user keeps the place, as in a browser. */
    @Test
    fun aValueFromTheAppMovesNothing() {
        show(top = 100)
        scroll.moveTo(500)
        root.host.batchRegistry.commit { field.applyControlValue("a new value", disabled = false) }
        rest()
        assertEquals(500, scroll.scrollY)
    }

    /** `element.focus()`: JS runs inside a JNI call, and Rust holds the document until it returns. */
    @Test
    fun aFocusFromJsScrollsAfterTheCall() {
        show(top = 900, height = 100)
        field.clearFocus()
        scroll.moveTo(0)
        root.host.deferListSync = true
        assertTrue(field.requestFocus())
        assertEquals("inside the call", 0, scroll.scrollY)
        root.host.deferListSync = false
        rest()
        assertTrue("the page scrolled", scroll.scrollY > 0)
        assertCaretIsVisible(BEFORE)
    }

    private companion object {
        const val SCROLL = 2L
        const val CONTENT = 3L
        const val FIELD = 4L
        const val INNER = 5L
        const val INNER_CONTENT = 6L
        const val WIDTH = 300
        const val PAGE = 1200
        const val INNER_BOX = 200
        const val INNER_PAGE = 800
        const val BEFORE = 500
        const val AFTER = 260
        const val SMALL = 120
    }
}
