package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The rows of a RecyclerView lie inside the padding and the border of the list, and the padding scrolls with them. The
 * list is at 40, 120 of a page that is larger. One pixel is one dp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "mdpi")
class ListPaddingTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private var content = 0f to 0f
    private val bound = ArrayList<Int>()
    private var seq = 0

    private fun list(case: PaddingCase): BakeRecyclerList {
        val context = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(context)
        if (case.rtl) list.layoutDirection = View.LAYOUT_DIRECTION_RTL
        repeat(14) { list.registerSlot(it, BakeView(context)) }
        list.setBindHandlers({ _, row -> bound.add(row) }, null)
        list.onContentSize = { w, h -> content = w to h }
        list.setListEdges(case.edges)
        list.setListFlags(case.flags)
        list.setListConfig(case.count, 50f, case.across)
        list.applyFrame(40, 120, 40 + case.width.toInt(), 120 + case.height.toInt())
        return list
    }

    private fun named(name: String) = PaddingCase.all().single { it.name == name }

    private fun BakeRecyclerList.view(row: Int): View? = (0 until childCount).map { getChildAt(it) }
        .firstOrNull { (getChildViewHolder(it) as SlotViewHolder).boundRow == row }

    private fun BakeRecyclerList.row(row: Int): List<Float>? =
        view(row)?.let { listOf(it.left, it.top, it.width, it.height).map(Int::toFloat) }

    private fun BakeRecyclerList.take(case: PaddingCase, step: PaddingCase.Step) {
        if (step.row >= 0) applyScrollToIndex(++seq, step.row, false)
        if (step.toEnd) applyScrollToIndex(++seq, LIST_GOAL_END, false)
        if (!step.to.isNaN()) scrollToDp(step.to, step.to)
        if (step.changesTheBox) {
            applyFrameDeferred(40, 120, 240, 120 + case.heightOf(step.at).toInt())
            step.padding?.let(::queueListEdges)
            flushPendingUpdates()
        } else {
            step.padding?.let(::setListEdges)
        }
        if (step.add > 0) setListConfig(metrics.itemCount + step.add, 50f, isAcross)
    }

    private val BakeRecyclerList.isAcross get() = layoutManager!!.canScrollHorizontally()

    private fun wrong(case: PaddingCase, list: BakeRecyclerList, at: PaddingCase.At): String? {
        val offset = list.currentScrollOffsetDp().let { if (case.across) it.first else it.second }
        if (abs(offset - at.offset) > 0.01f) return "offset $offset, not ${at.offset}"
        val box = if (case.across) case.width else case.heightOf(at)
        val size = max(box, if (case.across) content.first else content.second)
        if (abs(size - at.content - 2 * case.border) > 0.01f) return "content $size, not ${at.content} and the border"
        for ((row, want) in case.show.zip(at.rows)) {
            val got = list.row(row)
            val (start, length) = if (case.across) want[0] to want[2] else want[1] to want[3]
            val inView = start < box - case.border && start + length > case.border
            if (got == null && inView) return "row $row is not there"
            if (got != null && got.zip(want).any { (a, b) -> abs(a - b) > 0.01f }) return "row $row at $got, not $want"
        }
        return null
    }

    /** Those where a row gets another height need a row that is not on the screen: [BakeListPaddingTest] has them. */
    @Test
    fun theRowsAreWhereChromiumPutsThem() {
        val cases = PaddingCase.all().filterNot { it.changesHeights }
        assertEquals("SETUP: cases", 28, cases.size)
        val wrong = cases.mapNotNull { case ->
            val list = list(case)
            val lines = listOfNotNull(wrong(case, list, case.at)?.let { "at first: $it" }) + case.steps.mapNotNull { step ->
                list.take(case, step)
                wrong(case, list, step.at)?.let { "${step.text}: $it" }
            }
            if (lines.isEmpty()) null else "${case.name}: ${lines.joinToString("\n    ")}"
        }
        assertTrue("${wrong.size} of ${cases.size}:\n${wrong.joinToString("\n")}", wrong.isEmpty())
    }

    /** The rows that stay in view keep their views. */
    @Test
    fun aChangeOfThePaddingBindsOnlyTheRowsThatComeIn() {
        val case = named("padding")
        val list = list(case)
        list.scrollToDp(0f, 260f)
        val row = checkNotNull(list.view(6)) { "SETUP: row 6 is in view" }
        assertEquals("SETUP: row 5 is at the upper edge", 0f, list.row(5)?.get(1))
        bound.clear()
        list.setListEdges(case.edges.copy(paddingTop = 20f))
        assertEquals(0f to 260f, list.currentScrollOffsetDp())
        assertEquals(60f, list.row(6)?.get(1))
        assertSame(row, list.view(6))
        assertEquals("row 4 comes in at the top", listOf(4), bound)
    }

    @Test
    fun theSamePaddingAgainDoesNothing() {
        val case = named("padding and a border")
        val list = list(case)
        var reports = 0
        list.onContentSize = { _, _ -> reports++ }
        list.setListEdges(case.edges.copy())
        assertEquals(0, reports)
        assertFalse(list.isLayoutRequested)
    }

    /** JavaScript and the core hear no offset that was right only between the box and the padding of one commit. */
    @Test
    fun theBoxAndThePaddingOfOneCommitLimitTheOffsetTogether() {
        val cases = PaddingCase.all().filter { it.changesTheBox }
        assertEquals("SETUP: cases", 4, cases.size)
        val wrong = cases.flatMap { case ->
            val list = list(case)
            case.steps.mapNotNull { step ->
                val heard = Heard(list)
                list.take(case, step)
                val others = (heard.offsets + heard.scrolls).filter { it != step.at.offset }
                if (others.isEmpty()) null else "${case.name}, ${step.text}: $heard"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /**
     * Two rows come at the end and the 100 px of padding below them go, in one commit. The list can scroll by 450 before
     * and after it, so 420 stays. With a box of 200 it can scroll by 400. Nobody hears the 350 or 300 of the old rows
     * without the padding, and no row above row 8 comes in.
     */
    @Test
    fun rowsThatComeAsThePaddingGoesLimitTheOffsetOnce() {
        val wrong = ArrayList<String>()
        for (height in listOf(150, 200)) for (namesRows in listOf(false, true)) {
            val list = list(named("padding"))
            list.setListEdges(BakeListEdges(paddingBottom = 100f))
            list.scrollToDp(0f, 420f)
            assertEquals("SETUP", 0f to 420f, list.currentScrollOffsetDp())
            val heard = Heard(list)
            if (height != 150) list.applyFrameDeferred(40, 120, 240, 120 + height)
            list.queueListEdges(BakeListEdges())
            if (namesRows) list.queueRows(BakeListRows(1, intArrayOf(10, 0, 2), 8, 8))
            list.queueListConfig(12, 50f, false)
            list.flushPendingUpdates()
            val want = if (height == 150) 420f else 400f
            val got = list.currentScrollOffsetDp().second
            val above = heard.rows.filter { it < 8 }
            val once = heard.offsets == listOf(want) && heard.scrolls.all { it == want } && heard.early.isEmpty()
            if (got != want || !once || above.isNotEmpty() || list.row(11) == null) {
                wrong += "$height px, names rows $namesRows: $got, $heard, not $want"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** What a commit says from its first part to its last layout, in order: the offsets, the content, the scrolls and the slots. */
    private class Heard(list: BakeRecyclerList) {
        val offsets = ArrayList<Float>()
        val sizes = ArrayList<Float>()
        val scrolls = ArrayList<Float>()
        val rows = ArrayList<Int>()
        val unbound = ArrayList<Int>()
        /** Said while parts of the commit were still missing. */
        val early = ArrayList<String>()

        init {
            fun say(what: String) { if (list.metrics.inCommit) early += what }
            list.onScrollOffset = { _, y -> say("offset $y"); offsets += y }
            list.onContentSize = { _, h -> say("content $h"); sizes += h }
            list.onScrollEvent = { _, y, _, _, _, _, _ -> say("scroll $y"); scrolls += y }
            list.onSlotLayout = { slot, row, _, _ -> say("slot $slot has row $row") }
            list.setBindHandlers({ _, row -> say("bind $row"); rows += row }, { slot -> say("unbind $slot"); unbound += slot })
        }

        override fun toString() = "offsets $offsets, contents $sizes, scrolls $scrolls, rows $rows, unbound $unbound, early $early"
    }

    /**
     * The scrolls of `docs/design/list-place/commits.json`, through the queue of a commit. The list goes from where it was to
     * where the scroll ends, with one layout: it says one offset, and binds no row that shows only on the way.
     */
    @Test
    fun aScrollInACommitGoesThereInOneStep() {
        val table = JSONObject(File("../../../docs/design/list-place/commits.json").readText()).getJSONArray("cases")
        val cases = (0 until table.length()).map(table::getJSONObject).filter { it.getJSONObject("set").has("to") }
        assertEquals("SETUP", 46, cases.size)
        val wrong = cases.mapNotNull { case ->
            val set = case.getJSONObject("set")
            val atEnd = case.optBoolean("atEnd")
            val measured = if (set.has("measured")) LIST_FLAG_DYNAMIC_HEIGHT else 0
            val list = list(named("padding"))
            list.setListFlags(if (atEnd) measured or LIST_FLAG_STICKY_BOTTOM else measured)
            list.setListEdges(BakeListEdges(paddingBottom = 60f))
            if (!atEnd) list.scrollToDp(0f, 400f)
            val from = if (atEnd) 410f else 400f
            assertEquals("SETUP: ${case.getString("name")}", 0f to from, list.currentScrollOffsetDp())

            val heard = Heard(list)
            if (set.has("box")) list.applyFrameDeferred(40, 120, 240, 120 + set.getInt("box"))
            if (set.has("below")) list.queueListEdges(BakeListEdges(paddingBottom = set.getInt("below").toFloat()))
            if (set.has("measured")) {
                val container = checkNotNull(list.view(8)) { "SETUP: row 8 is in view" } as ViewGroup
                list.recordSlotFrameDp(container.getChildAt(0), 200f, set.getInt("measured").toFloat())
            }
            if (set.has("follows")) list.queueListFlags(measured or LIST_FLAG_STICKY_BOTTOM)
            if (set.has("count") || set.has("row")) {
                list.queueListConfig(set.optInt("count", 10), set.optInt("row", 50).toFloat(), false)
            }
            list.queueScrollTo(0f, set.getInt("to").toFloat(), false)
            list.syncDynamicSlotMeasurements()
            list.flushPendingUpdates()

            val want = case.getInt("offset").toFloat()
            val box = set.optInt("box", 150)
            val row = set.optInt("row", 50)
            val first = (want / max(50, row)).toInt() - 1
            val last = ((want + box) / minOf(row, set.optInt("measured", 50))).toInt() + 1
            val far = heard.rows.filter { it !in first..last }
            val ok = heard.offsets == listOf(want) && heard.sizes.size == 1 && heard.scrolls.all { it == want } &&
                heard.scrolls.size <= 1 && heard.rows.size == heard.rows.toSet().size && far.isEmpty() &&
                heard.unbound.size == heard.unbound.toSet().size && heard.early.isEmpty() &&
                list.currentScrollOffsetDp().second == want
            if (ok) null else "${case.getString("name")}: $heard, far $far, not $want"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** The padding of the commit makes the end that the scroll goes to. The scroll starts from where the commit left the list. */
    @Test
    fun anAnimatedScrollInACommitStartsWhenTheCommitIsOver() {
        for ((asked, want) in listOf(380f to 380f, 9999f to 390f)) {
            val list = list(named("padding"))
            list.setListEdges(BakeListEdges())
            list.scrollToDp(0f, 350f)
            val heard = Heard(list)
            list.queueListEdges(BakeListEdges(paddingBottom = 40f))
            list.queueListConfig(10, 50f, false)
            list.queueScrollTo(0f, asked, true)
            list.flushPendingUpdates()
            assertTrue("to $asked: $heard", list.isProgrammaticSmoothScrollForTest)
            assertEquals("to $asked", 0 to (want - 350f).toInt(), list.lastSmoothScrollDeltaPxForTest)
            assertEquals("to $asked", 350f, list.currentScrollOffsetDp().second)
            assertEquals("to $asked", emptyList<String>(), heard.early)
        }
    }

    /** The list is where the scroll ends: nothing is animated, no goal stays, and the core hears the place. */
    @Test
    fun aScrollThatMovesNothingAtTheEndOfTheCommitLeavesNoGoal() {
        for (animated in listOf(true, false)) for (asked in listOf(390f, 9999f)) {
            val list = list(named("padding"))
            list.setListEdges(BakeListEdges(paddingBottom = 40f))
            list.scrollToDp(0f, 390f)
            val heard = Heard(list)
            list.applyFrameDeferred(40, 120, 240, 272)
            list.queueListEdges(BakeListEdges(paddingBottom = 42f))
            list.queueScrollTo(0f, asked, animated)
            list.flushPendingUpdates()
            val what = "to $asked, animated $animated: $heard"
            assertFalse(what, list.isProgrammaticSmoothScrollForTest)
            assertEquals(what, null, list.lastSmoothScrollDeltaPxForTest)
            assertEquals(what, 390f, list.currentScrollOffsetDp().second)
            assertEquals(what, setOf(390f), heard.offsets.toSet())
            assertEquals(what, emptyList<String>(), heard.early)
            // A goal would take the list to its new end.
            list.setListConfig(12, 50f, false)
            assertEquals(what, 390f, list.currentScrollOffsetDp().second)
        }
    }

    /** A row and the end are where the rows and the heights of the whole commit put them, and only the last wish counts. */
    @Test
    fun aScrollToARowInACommitCountsWithTheRowsOfThatCommit() {
        val wishes = listOf<Pair<Float, (BakeRecyclerList) -> Unit>>(
            150f to { it.queueScrollTo(0f, 20f, false); it.queueScrollToIndex(1, 3, false) },
            450f to { it.queueScrollToIndex(1, 3, false); it.queueScrollToIndex(2, LIST_GOAL_END, false) },
            20f to { it.queueScrollToIndex(1, LIST_GOAL_END, false); it.queueScrollTo(0f, 20f, false) },
        )
        for ((want, wish) in wishes) {
            val list = list(named("padding"))
            list.setListEdges(BakeListEdges(paddingBottom = 100f))
            list.scrollToDp(0f, 420f)
            val heard = Heard(list)
            list.queueListEdges(BakeListEdges())
            list.queueRows(BakeListRows(1, intArrayOf(10, 0, 2), 8, 8))
            list.queueListConfig(12, 50f, false)
            wish(list)
            list.flushPendingUpdates()
            assertEquals("$heard", listOf(listOf(want), listOf(600f)), listOf(heard.offsets, heard.sizes))
        }
    }

    /**
     * Within 24 dp of its end a `stickyToBottom` list follows it, but only a new end or a new box takes it there. The list
     * moves on its page, and its rows are measured again and are as high as before.
     */
    @Test
    fun aListThatOnlyMovesOnItsPageStaysNearItsEnd() {
        val list = list(named("padding"))
        list.setListEdges(BakeListEdges())
        list.setListFlags(LIST_FLAG_STICKY_BOTTOM or LIST_FLAG_DYNAMIC_HEIGHT)
        list.scrollToDp(0f, 340f)
        assertEquals("SETUP: it follows its end", true to 340f, list.metrics.isPinnedToBottom to list.currentScrollOffsetDp().second)
        val heard = Heard(list)
        list.applyFrameDeferred(50, 120, 250, 270)
        list.syncDynamicSlotMeasurements()
        list.flushPendingUpdates()
        assertEquals("$heard", 340f to emptyList<Float>(), list.currentScrollOffsetDp().second to heard.scrolls)
        assertEquals("it is at its new place", 50, list.left)
        list.applyFrameDeferred(60, 120, 260, 270)
        list.queueListEdges(BakeListEdges(paddingLeft = 5f))
        list.syncDynamicSlotMeasurements()
        list.flushPendingUpdates()
        assertEquals("a new padding is a new box", 350f, list.currentScrollOffsetDp().second)
    }

    /**
     * The rows are 50 high and the app said 40. They have no other change to come with: the host measures them after a
     * finger brought them in, and one that grows says so itself. The core limits a scroll of the app by the
     * end it heard last, so it hears of each new one before anything else runs.
     */
    @Test
    fun anEndThatIsMeasuredWithoutACommitIsToldAtOnce() {
        val context = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(context)
        val slots = List(14) { BakeView(context) }
        slots.forEachIndexed(list::registerSlot)
        list.onContentSize = { w, h -> content = w to h }
        list.setListFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        list.setListConfig(10, 40f, false)
        list.applyFrame(40, 120, 240, 270)
        for (slot in slots) list.recordSlotFrameDp(slot, 200f, 50f)
        val first = content.second
        repeat(15) {
            list.scrollBy(0, 30)
            list.syncDynamicSlotMeasurements()
            assertEquals("step $it", list.metrics.maxScrollDp(), content.second - 150f)
        }
        assertTrue("SETUP: rows were measured: $first, $content", content.second > first)
        val end = content.second
        val slot = (checkNotNull(list.view(9)) { "SETUP: row 9 is in view" } as ViewGroup).getChildAt(0)
        list.onSlotMeasured(slot, 200f, 90f)
        assertEquals(end + 40f, content.second)
        list.scrollToDp(0f, end + 40f - 150f)
        assertEquals(end + 40f - 150f, list.currentScrollOffsetDp().second)
    }

    /** One commit on ten rows of 50 with 100 px of padding below them, in a box of 150. The list is at 420 of 450. */
    private class Mix(val name: String, val want: Float, val flags: Int = 0, val parts: (BakeRecyclerList) -> Unit)

    private fun BakeRecyclerList.lastRowGrows() {
        val container = checkNotNull(view(9)) { "SETUP: row 9 is in view" } as ViewGroup
        recordSlotFrameDp(container.getChildAt(0), 200f, 110f)
    }

    private val mixes = listOf(
        Mix("higher rows", 420f) { it.queueListConfig(10, 60f, false) },
        Mix("more rows, and the list now follows its end", 450f) {
            it.queueListFlags(LIST_FLAG_STICKY_BOTTOM)
            it.queueListConfig(12, 50f, false)
        },
        Mix("named rows, and the list now follows its end", 450f) {
            it.queueListFlags(LIST_FLAG_STICKY_BOTTOM)
            it.queueRows(BakeListRows(1, intArrayOf(10, 0, 2), 8, 8))
            it.queueListConfig(12, 50f, false)
        },
        Mix("a row grows in view and one comes", 420f, LIST_FLAG_DYNAMIC_HEIGHT) {
            it.lastRowGrows()
            it.queueListConfig(11, 50f, false)
        },
        Mix("a lower box", 420f) { it.applyFrameDeferred(40, 120, 240, 120 + 80) },
        Mix("another place, higher rows", 420f) {
            it.applyFrameDeferred(40, 150, 240, 150 + 150)
            it.queueListConfig(10, 60f, false)
        },
    )

    /** Only all parts of a commit say where the content ends. Nobody hears of an offset that was right between two of them. */
    @Test
    fun aCommitLimitsTheOffsetAfterItsLastPart() {
        val wrong = mixes.mapNotNull { mix ->
            val list = list(named("padding"))
            list.setListFlags(mix.flags)
            list.setListEdges(BakeListEdges(paddingBottom = 100f))
            list.scrollToDp(0f, 420f)
            assertEquals("SETUP: ${mix.name}", 0f to 420f, list.currentScrollOffsetDp())
            val heard = Heard(list)
            mix.parts(list)
            list.queueListEdges(BakeListEdges())
            list.syncDynamicSlotMeasurements()
            list.flushPendingUpdates()
            val got = list.currentScrollOffsetDp().second
            val ok = got == mix.want && heard.offsets == listOf(mix.want) && heard.scrolls.all { it == mix.want } &&
                heard.sizes.size == 1 && heard.early.isEmpty() && heard.unbound.size == heard.unbound.toSet().size
            if (ok) null else "${mix.name}: $got, $heard, not ${mix.want}"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** Whatever a commit brought, a box that becomes higher after it limits the offset at once. */
    @Test
    fun aCommitThatBringsNothingNewEndsToo() {
        val nothing = listOf<(BakeRecyclerList) -> Unit>(
            { it.queueRows(BakeListRows(1, intArrayOf(10, 0, 2), 8, 8)) },
            { it.queueListConfig(10, 50f, false) },
            { it.queueListFlags(0) },
            { it.queueListEdges(BakeListEdges(paddingBottom = 100f)) },
            {},
        )
        val offsets = nothing.map { parts ->
            val list = list(named("padding"))
            list.applyRows(BakeListRows(1, intArrayOf(9, 0, 1), 8, 8), 10)
            list.setListEdges(BakeListEdges(paddingBottom = 100f))
            list.scrollToDp(0f, 420f)
            parts(list)
            list.flushPendingUpdates()
            list.applyFrameDeferred(40, 120, 240, 120 + 200)
            list.flushPendingUpdates()
            list.currentScrollOffsetDp().second
        }
        assertEquals(List(5) { 400f }, offsets)
    }

    /** A part that fails does not leave the list waiting for the rest of its commit. */
    @Test
    fun aCommitThatFailsHalfwayIsOver() {
        val list = list(named("padding"))
        list.setListEdges(BakeListEdges(paddingBottom = 100f))
        list.scrollToDp(0f, 420f)
        list.queueListEdges(BakeListEdges(paddingBottom = 90f))
        // Half of an edit of rows.
        list.queueRows(BakeListRows(1, intArrayOf(10, 0), 8, 8))
        assertThrows(IndexOutOfBoundsException::class.java) { list.flushPendingUpdates() }
        assertFalse(list.metrics.inCommit)
        list.applyFrameDeferred(40, 120, 240, 120 + 200)
        list.flushPendingUpdates()
        assertEquals(390f, list.currentScrollOffsetDp().second)
    }

    /** The list follows its end, also when a row goes and more padding than its height comes in one commit. */
    @Test
    fun aListAtItsEndFollowsItWhenARowMakesPlaceForPadding() {
        val list = list(named("padding"))
        list.setListEdges(BakeListEdges())
        list.setListFlags(LIST_FLAG_STICKY_BOTTOM)
        assertEquals("SETUP: at the end", 0f to 350f, list.currentScrollOffsetDp())
        list.queueListEdges(BakeListEdges(paddingBottom = 100f))
        list.queueListConfig(9, 50f, false)
        list.flushPendingUpdates()
        assertEquals(0f to 400f, list.currentScrollOffsetDp())
    }

    /** A row scrolls under the border and is cut there, so a finger on the border is on the list. */
    @Test
    fun aFingerOnTheBorderIsOnTheListAndNotOnTheRowUnderIt() {
        val list = list(named("padding and a border"))
        list.scrollToDp(0f, 20f)
        assertEquals("SETUP: row 0 is under the upper border", listOf(42f, -8f, 136f, 50f), list.row(0))
        fun takes(x: Float, y: Float): Boolean {
            val down = MotionEvent.obtain(0, 0, MotionEvent.ACTION_DOWN, x, y, 0)
            return list.onInterceptTouchEvent(down).also { down.recycle() }
        }
        assertEquals(listOf(true, false), listOf(takes(100f, 1f), takes(100f, 2f)))
        assertEquals(listOf(true, true, true), listOf(takes(100f, 149f), takes(1f, 50f), takes(199f, 50f)))
    }

    /** With `pointer-events: none` a list is not there for a finger, and its border is not either. */
    @Test
    fun aFingerOnTheBorderOfAListWithPointerEventsNoneIsOnWhatLiesBehind() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val host = BakeViewHost(activity, { _, _, _, _ -> }, {}, { _, _ -> }, { _, _, _, _, _ -> })
        val page = BakeView(activity)
        val behind = BakeView(activity)
        var taps = 0
        behind.setOnClickListener { taps++ }
        page.addView(behind)
        val list = list(named("padding and a border"))
        page.addView(list)
        activity.setContentView(page)
        page.applyFrame(0, 0, 400, 500)
        behind.applyFrame(0, 0, 400, 500)
        fun tapsAt(x: Float, y: Float): Int {
            val before = taps
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(0, 10, action, x, y, 0)
                page.dispatchTouchEvent(event)
                event.recycle()
            }
            shadowOf(Looper.getMainLooper()).idle()
            return taps - before
        }
        val places = listOf(100f to 121f, 41f to 200f, 239f to 200f, 100f to 269f)
        assertEquals("SETUP: beside the list", 1, tapsAt(20f, 20f))
        assertEquals("the border of the list", listOf(0, 0, 0, 0), places.map { (x, y) -> tapsAt(x, y) })
        host.setVisual(list, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, 0, BORDER_STYLE_PASSES_POINTER_FLAG)
        assertEquals("what lies behind it", listOf(1, 1, 1, 1), places.map { (x, y) -> tapsAt(x, y) })
    }

    /** One commit has the box, the padding and the rows. The last thing that JavaScript hears is where the list rests. */
    @Test
    fun theBoxAndThePaddingOfOneCommitGoTogether() {
        val case = named("follows its end, more padding below")
        val list = list(case)
        val said = ArrayList<Float>()
        list.onScrollEvent = { _, y, _, _, _, _, _ -> said += y }
        list.applyFrameDeferred(40, 120, 240, 320)
        list.queueListEdges(case.edges.copy(paddingBottom = 80f))
        list.queueListConfig(12, 50f, false)
        list.flushPendingUpdates()
        assertEquals("10 + 600 + 80 less 196", 0f to 494f, list.currentScrollOffsetDp())
        assertEquals(listOf(42f, 68f, 136f, 50f), list.row(11))
        assertEquals(494f, said.last())
    }
}
