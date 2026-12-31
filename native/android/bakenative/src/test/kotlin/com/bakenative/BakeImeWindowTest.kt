package com.bakenative

import android.app.Activity
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.widget.EditText
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy

/**
 * The extra window that learns about the keyboard for a window with adjustNothing. The window manager is a list
 * here, and what the system says to the extra window is put in by hand. That a device says it is for the device tests.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeWindowTest {
    private val controller = visibleActivity()
    private val activity: Activity = controller.get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()
    private val open = mutableListOf<View>()
    private var added = 0
    private var refuse: RuntimeException? = null
    private var visibleBottom = 0
    private val realManager = BakeImeWindow.windowManagerOf

    @Before
    fun listTheWindows() {
        activity.window.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        val handler = InvocationHandler { _, method, args ->
            when (method.name) {
                "addView" -> {
                    added++
                    refuse?.let { throw it }
                    (args[0] as View).layoutParams = args[1] as ViewGroup.LayoutParams
                    open += args[0] as View
                }
                "removeViewImmediate" -> assertTrue("removed twice", open.remove(args[0]))
                else -> throw AssertionError(method.name)
            }
            null
        }
        val manager = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(WindowManager::class.java), handler) as WindowManager
        BakeImeWindow.windowManagerOf = { manager }
    }

    @After
    fun nothingIsLeft() {
        if (!activity.isDestroyed) controller.pause().stop().destroy()
        BakeImeWindow.windowManagerOf = realManager
        assertEquals(emptyList<View>(), open)
        assertNull(BakeImeWindow.of(decor))
    }

    private fun root(top: Int = 0, bottom: Int = 800): BakeNativeRootView {
        val root = try {
            BakeNativeRootView.skipNativeInitForTest = true
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.imeState.movement.animationsAreOn = { false }
        // The system has nothing else to say here. [BakeImeResizeTest] has a window that is behind.
        root.imeState.below30.layOutAgain = {
            root.reportImeBelow30(it)
            true
        }
        // Only the extra window knows. The window with the root sees no keyboard.
        root.imeState.below30.visibleBottom = VisibleBottom { if (it in open) visibleBottom else it.height }
        decor.addView(root)
        root.pageScrollView.addView(EditText(activity))
        decor.layout(0, 0, 400, 800)
        root.layout(0, top, 400, bottom)
        root.field.layout(0, 0, 200, 40)
        noInsets(decor)
        return root
    }

    private val BakeNativeRootView.field: EditText get() = pageScrollView.getChildAt(pageScrollView.childCount - 1) as EditText

    private fun noInsets(window: View) {
        val attachInfo = ReflectionHelpers.getField<Any>(window, "mAttachInfo")
        val insets = ReflectionHelpers.callConstructor(
            WindowInsets::class.java, ReflectionHelpers.ClassParameter.from(Rect::class.java, Rect()),
        )
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl"), "mLastWindowInsets", insets)
    }

    private fun hostField() = EditText(activity).also {
        decor.addView(it)
        it.layout(0, 0, 200, 40)
    }

    /** The system lays out the extra window and says how far the user can see. */
    private fun tell(visible: Int) {
        visibleBottom = visible
        val window = open.single()
        window.layout(0, 0, 1, 800)
        window.viewTreeObserver.dispatchOnGlobalLayout()
    }

    private fun BakeNativeRootView.isOpen() = handleKeyboardModuleCallTyped("isVisible") as Boolean

    @Test
    fun aFieldOfTheRootOpensOneWindowThatReportsTheKeyboard() {
        val root = root()
        assertEquals(0, added)
        assertTrue(root.field.requestFocus())
        val params = open.single().layoutParams as LayoutParams
        assertEquals(LayoutParams.TYPE_APPLICATION_PANEL, params.type)
        assertSame(decor.windowToken, params.token)
        val passive = LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCHABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN
        assertEquals("never the keyboard's target", passive, params.flags and (passive or LayoutParams.FLAG_ALT_FOCUSABLE_IM))
        assertEquals(1, params.width)
        assertEquals("the host's mode stays", LayoutParams.SOFT_INPUT_ADJUST_NOTHING, activity.window.attributes.softInputMode)

        for (visible in listOf(800, 500, 500, 540, 540, 800, 800)) tell(visible)
        assertEquals(listOf("didShow" to 300, "didShow" to 260, "didHide" to 0), events)
        assertFalse(root.isOpen())
        assertEquals("one window for all of it", 1, added)
    }

    @Test
    fun aFieldOfTheHostOpensNone() {
        root()
        assertTrue(hostField().requestFocus())
        assertEquals(0, added)
    }

    @Test
    fun theWindowStaysUntilTheKeyboardHasGone() {
        val root = root()
        val host = hostField()
        root.field.requestFocus()
        tell(500)
        assertTrue(host.requestFocus())
        assertTrue("the keyboard is still open", root.isOpen())
        tell(800)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
        assertEquals(emptyList<View>(), open)
        // Without a keyboard it goes with the focus.
        root.field.requestFocus()
        assertEquals(1, open.size)
        host.requestFocus()
        assertEquals(emptyList<View>(), open)
    }

    @Test
    fun otherModesAndFloatingWindowsNeedNone() {
        val root = root()
        val others = listOf(
            LayoutParams.SOFT_INPUT_ADJUST_RESIZE, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_UNSPECIFIED,
        )
        for (mode in others) {
            activity.window.setSoftInputMode(mode)
            root.field.clearFocus()
            root.field.requestFocus()
            assertEquals(0, added)
        }
        activity.window.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        activity.window.setLayout(400, ViewGroup.LayoutParams.WRAP_CONTENT)
        root.field.clearFocus()
        root.field.requestFocus()
        assertEquals("the system moves it above the keyboard", 0, added)
    }

    @Test
    fun twoRootsInOneWindowShareOne() {
        val upper = root(0, 400)
        val lower = root(400, 800)
        upper.field.requestFocus()
        tell(500)
        assertEquals(setOf("didShow" to 0, "didShow" to 300), events.toSet())
        assertEquals(2, events.size)
        lower.field.requestFocus()
        assertEquals(1, added)
        // The first one leaves, the window stays for the other.
        decor.removeView(upper)
        assertEquals(1, open.size)
        assertTrue(lower.isOpen())
    }

    @Test
    fun anOffsetRootAndARotationGetTheirOwnPart() {
        val root = root(100, 600)
        root.field.requestFocus()
        tell(500)
        decor.layout(0, 0, 800, 400)
        root.layout(0, 50, 800, 350)
        tell(180)
        assertEquals(listOf("didShow" to 100, "didShow" to 170), events)
    }

    @Test
    fun aRefusedWindowIsNoCrashAndIsNotAskedForAgain() {
        val errors = listOf(
            WindowManager.BadTokenException("gone"), WindowManager.InvalidDisplayException("gone"), SecurityException("no"),
        )
        for (error in errors) {
            added = 0
            refuse = error
            val root = root()
            repeat(3) {
                root.field.clearFocus()
                root.field.requestFocus()
            }
            assertEquals(1, added)
            assertFalse(root.isOpen())
            assertEquals(emptyList<Any>(), events)
            decor.removeView(root)
        }
    }

    /** Unknown looks like closed: never open with height 0, and an open one does not stay open. */
    @Test
    fun aRefusedWindowSaysClosed() {
        val root = root()
        refuse = WindowManager.BadTokenException("gone")
        // The host had another mode before, and its keyboard was open.
        root.imeBottomInsetPx = 300
        root.imeState.movement.overlapPx = 300
        root.field.requestFocus()
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        repeat(2) { decor.viewTreeObserver.dispatchOnGlobalLayout() }
        assertEquals(1, added)
        assertEquals(listOf("didHide" to 0), events)
        assertFalse(root.isOpen())
        assertEquals(0, (root.handleKeyboardModuleCallTyped("getHeight") as Number).toInt())
    }

    /** The host's field had the keyboard first. Nothing told this window, so the root learns it with its own field. */
    @Test
    fun aKeyboardThatIsAlreadyOpenIsReportedWithTheFocus() {
        val root = root()
        hostField().requestFocus()
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        assertEquals(emptyList<Any>(), events)
        root.field.requestFocus()
        tell(500)
        assertEquals(listOf("didShow" to 300), events)
        assertTrue(root.isOpen())
    }

    @Test
    fun aHiddenRootHasNone() {
        val root = root()
        root.field.requestFocus()
        tell(500)
        // Android takes the focus from a hidden field, and with it the keyboard.
        root.visibility = View.INVISIBLE
        assertEquals(emptyList<View>(), open)
        assertNull(BakeImeWindow.of(decor))
        root.visibility = View.VISIBLE
        assertEquals(emptyList<View>(), open)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
    }

    @Test
    fun aWindowThatWasToldNothingYetIsNoReasonToSayClosed() {
        val root = root()
        root.imeBottomInsetPx = 300
        root.field.requestFocus()
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        assertTrue(root.isOpen())
        tell(800)
        assertFalse(root.isOpen())
    }

    @Test
    fun aRemovedRootAndAFinishedActivityLeaveNone() {
        val first = root()
        first.field.requestFocus()
        tell(500)
        decor.removeView(first)
        assertEquals(emptyList<View>(), open)
        assertNull(BakeImeWindow.of(decor))

        root().field.requestFocus()
        tell(500)
        activity.finish()
        controller.pause().stop().destroy()
        assertEquals(emptyList<View>(), open)
    }

    @Test
    fun aDialogHasItsOwnAndThePageBehindNone() {
        val root = root()
        root.field.requestFocus()
        val ofPage = open.single()
        val panel = BakeModalView(activity)
        val field = BakeTextInput(activity)
        panel.addView(field)
        panel.applyFrame(0, 0, 400, 800)
        root.presentOrUpdateModalDialog(panel, 0)
        shadowOf(Looper.getMainLooper()).idle()
        val window = root.modalState.dialog!!.window!!.decorView
        window.layout(0, 0, 400, 800)
        field.layout(0, 0, 200, 40)
        noInsets(window)
        assertTrue(field.requestFocus())
        assertNotSame(ofPage, open.single())
        assertSame(window.windowToken, (open.single().layoutParams as LayoutParams).token)
        tell(500)
        assertTrue(root.isOpen())
        root.dismissModalDialog(clearNativeViewport = false)
        assertNull(BakeImeWindow.of(window))
        assertTrue("only the page's field can have one now", open.all { (it.layoutParams as LayoutParams).token === decor.windowToken })
    }

    private fun openFloatingSheet(root: BakeNativeRootView) {
        val panel = BakeModalView(activity)
        val field = BakeTextInput(activity)
        panel.addView(field)
        panel.applyFrame(0, 0, 400, 300)
        root.presentOrUpdateSheetDialog(panel)
        shadowOf(Looper.getMainLooper()).idle()
        val window = root.sheetState.dialog!!.window!!
        assertTrue(window.isFloating)
        window.decorView.layout(0, 0, 400, 300)
        field.layout(0, 0, 200, 40)
        noInsets(window.decorView)
        assertTrue(field.requestFocus())
        window.decorView.viewTreeObserver.dispatchOnGlobalLayout()
        decor.viewTreeObserver.dispatchOnGlobalLayout()
    }

    @Test
    fun aKeyboardThatWasOpenForThePageStaysItsOwnUnderAFloatingSheet() {
        val root = root()
        root.field.requestFocus()
        tell(500)
        openFloatingSheet(root)
        assertEquals("the keyboard is still open", listOf("didShow" to 300), events)
        assertEquals("only the page's window", 1, added)
        // Its height changes, then it goes for a moment, as it can when the sheet's field takes it over.
        for (visible in listOf(540, 800, 500)) tell(visible)
        assertEquals(listOf("didShow" to 260, "didHide" to 0, "didShow" to 300), events.drop(1))
        events.clear()
        root.dismissSheetDialog(notifyJs = false)
        assertEquals("the sheet has gone, the keyboard has not", emptyList<Any>(), events)
        assertTrue(root.isOpen())
        repeat(2) { tell(800) }
        assertEquals(listOf("didHide" to 0), events)
        assertFalse(root.isOpen())
    }

    @Test
    fun aFieldInAFloatingSheetReportsNothingAndThePageReportsAgainAfterIt() {
        val root = root()
        root.field.requestFocus()
        openFloatingSheet(root)
        assertEquals("no window while nobody would be told", emptyList<View>(), open)
        assertFalse(root.isOpen())
        root.dismissSheetDialog(notifyJs = false)
        assertEquals(emptyList<Any>(), events)
        for (visible in listOf(800, 500, 800)) tell(visible)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
    }

    @Test
    @Config(sdk = [30])
    fun fromAndroid11OnThereIsNone() {
        root().field.requestFocus()
        assertEquals(0, added)
        assertNull(BakeImeWindow.of(decor))
    }
}
