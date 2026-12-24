package com.bakenative

import android.os.Looper
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/**
 * A floating sheet over a page whose field has the focus. A field keeps the focus of its own window while another window is in
 * front. The law:
 * - A keyboard was open when the sheet came: the page is told until the sheet has gone, also when that keyboard closes and the
 *   sheet's field opens it again. With adjustNothing the extra window stays for that, and goes only when the page's field loses
 *   the focus, not with the keyboard.
 * - None was open: the page is told nothing of the sheet's keyboard, and there is no extra window until the sheet has gone.
 * - Each opening or closing is one start and one end for the page, and costs at most what [limits] says. Nothing else costs.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeSheetTest {
    private val closed = ImeScreen("portrait", 1080, 2400, 126, 0)
    private val open = closed.copy(keyboard = 867)

    /** Questions to the system and readings for one opening or closing. An API 28 emulator needed as many. */
    private val limits = mapOf(
        LayoutParams.SOFT_INPUT_ADJUST_NOTHING to (1 to 4), LayoutParams.SOFT_INPUT_ADJUST_PAN to (1 to 2),
        LayoutParams.SOFT_INPUT_ADJUST_RESIZE to (0 to 1),
    )

    private fun ImePhone.becomesAndRests(screen: ImeScreen) {
        systemHas(screen)
        while (true) {
            val window = behind().firstOrNull() ?: break
            tell(window)
            layOut(window)
        }
        var answers = 0
        while (answers < 20 && followUp()) answers++
    }

    private fun ImePhone.showSheet() {
        val panel = BakeModalView(controller.get())
        val inSheet = BakeTextInput(controller.get())
        panel.addView(inSheet)
        panel.applyFrame(0, 0, 400, 300)
        root.presentOrUpdateSheetDialog(panel)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(root.isFloatingSheetOnTop())
        assertTrue(inSheet.requestFocus())
        assertTrue("the page's field keeps the focus of its window", field.isFocused)
    }

    private fun ImePhone.hideSheet() {
        root.dismissSheetDialog(notifyJs = false)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun ImePhone.forget() {
        events.clear()
        asked = 0
        reads = 0
    }

    @Test
    fun aSheetOverAnOpenKeyboardTellsThePageEachChangeOnce() {
        for ((mode, limit) in limits) {
            val phone = ImePhone(ImeCase("mode $mode", mode, listOf(closed), false))
            val hasExtra = mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING
            phone.becomesAndRests(open)
            assertEquals("mode $mode", 867, phone.root.imeBottomInsetPx)
            phone.showSheet()
            for ((step, screen) in listOf("the sheet is there" to closed, "its field has the keyboard" to open, "closed again" to closed)) {
                val name = "mode $mode, $step"
                phone.forget()
                phone.becomesAndRests(screen)
                val (asked, reads) = phone.asked to phone.reads
                println("$name: asked $asked, read $reads, ${phone.events}")
                val told = if (screen === open) "didShow" to 867 else "didHide" to 0
                assertEquals(name, listOf(told), phone.events.filter { it.first.startsWith("did") })
                assertTrue("$name: asked $asked, read $reads", asked <= limit.first && reads <= limit.second)
                assertEquals("$name: the extra window", hasExtra, phone.extra() != null)
                phone.forget()
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
                assertEquals("$name: without a layout", listOf(0, 0, 0), listOf(phone.asked, phone.reads, phone.events.size))
                repeat(20) { phone.windows().forEach(phone::layOut) }
                assertEquals("$name: layouts without a change", 0 to 0, phone.asked to phone.events.size)
            }
            phone.hideSheet()
            assertEquals("mode $mode: the sheet has gone", hasExtra, phone.extra() != null)
            phone.focus(false)
            assertEquals("mode $mode: the page's field has no focus", null, phone.extra())
            phone.close()
        }
    }

    @Test
    fun aSheetWithoutAKeyboardBeforeItTellsThePageNothing() {
        for (mode in limits.keys) {
            val phone = ImePhone(ImeCase("mode $mode", mode, listOf(closed), false))
            val hasExtra = mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING
            assertEquals("mode $mode: before", hasExtra, phone.extra() != null)
            phone.showSheet()
            assertEquals("mode $mode: sheet", null, phone.extra())
            phone.forget()
            for (screen in listOf(open, closed)) phone.becomesAndRests(screen)
            assertEquals("mode $mode", listOf(0, 0, 0), listOf(phone.asked, phone.reads, phone.events.size))
            assertEquals("mode $mode: sheet's keyboard", null, phone.extra())
            phone.hideSheet()
            assertEquals("mode $mode: the sheet has gone", hasExtra, phone.extra() != null)
            phone.close()
        }
    }
}
