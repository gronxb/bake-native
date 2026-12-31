package com.bakenative

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.ListUpdateCallback
import com.bakenative.batch.DecodedListConfig
import com.bakenative.batch.HostNodeKind
import java.io.File
import java.time.Duration
import kotlin.random.Random
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private class Run(val rows: IntRange, val distance: Float, val fromEnd: Boolean)

/** The rule of `docs/design/list-place/empty-rows.json`, which the core has (`bake-core/list_empty_rows.rs`). */
private fun rule(runs: List<Run>, marked: Set<Int>, limit: Int): List<Int> {
    val near = runs.sortedBy { it.distance }.map { if (it.fromEnd) it.rows.reversed() else it.rows.toList() }
    val first = near.map { rows -> rows.firstOrNull { it in marked } ?: rows.first() }
    val others = near.flatten().filter { it !in first }.sortedBy { it !in marked }
    return (first + others.take(maxOf(0, limit - first.size))).sorted()
}

private var choices = 0
private val core = BakeEmptyRowChoice { runs, tops, runCount, marked, markedCount, offset, viewport, maxScroll, inverted, edge, limit, out ->
    choices++
    val all = (0 until runCount).map { i ->
        val end = offset + viewport
        val fromEnd = if (inverted) maxScroll - offset > 0.5f && tops[i] >= end - edge else offset > 0f && tops[i] <= offset + edge
        Run(runs[2 * i] until runs[2 * i + 1], maxOf(offset - tops[i], tops[i] - end, 0f), fromEnd)
    }
    val (near, far) = all.partition { it.distance <= viewport }
    val again = marked.take(markedCount).toSet()
    val rows = (rule(near, again, limit) + rule(far, again, 0)).sorted()
    rows.forEachIndexed { i, row -> out[i] = row }
    val first = maxOf(0, all.indexOfFirst { it.distance <= viewport })
    out[rows.size] = first
    out[rows.size + 1] = first + near.size
    rows.size
}

/** Rows that are 0 high in a list of 300 x 200 with 24 slots. A slot gets a frame only when its size changes, as the core does it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListEmptyRowsTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val shownActivity = ShownActivity()

    private val activity = shownActivity.activity
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private val slots = ArrayList<View>()
    private val rows = IntArray(MOST_SLOTS) { -1 }
    private val sizes = FloatArray(MOST_SLOTS) { -1f }
    private var shown: BakeRecyclerList? = null
    private var binds = 0
    private var asked = 0

    /** The rows that the list names for slots that are not there, and how many slots each of its asks is for. */
    private val named = HashMap<Int, Int>()
    private val wanted = ArrayList<Int>()
    private var lastNamed = 0
    private var lost = 0
    private var inOneCommit = false
    private var nextView = 2L
    private var height: (Int) -> Float = { 0f }

    /** Off: the first screen is there before JavaScript, and an event for it is lost. */
    private var jsRuns = true

    private fun draw(slot: Int) {
        val now = height(rows[slot])
        if (sizes[slot] == now) return
        sizes[slot] = now
        root.host.setFrame(slots[slot], 0f, 0f, 300f, now)
    }

    private fun openPage(height: (Int) -> Float) {
        shown?.let {
            it.setBindHandlers(null, null)
            (it.parent as ViewGroup).removeView(it)
        }
        slots.clear()
        named.clear()
        wanted.clear()
        lastNamed = 0
        rows.fill(-1)
        sizes.fill(-1f)
        this.height = height
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        main.idleFor(Duration.ofMillis(50))
        root.pageScrollView.applyFrame(0, 0, 600, 800)
    }

    private fun list(count: Int, flags: Int = 0, choice: BakeEmptyRowChoice? = core, height: (Int) -> Float): BakeRecyclerList {
        openPage(height)
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        for (i in 0 until SLOTS) slots += host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) }
        listen(list, choice)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT or flags)
        host.setListConfig(list, count, 50f, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        settle()
        return list
    }

    /** The first commit as the core sends it: JavaScript has drawn a row in each slot, and a slot has its frame before the list has the slot. */
    private fun listOfTheFirstCommit(count: Int, flags: Int = 0, high: Float = 200f, height: (Int) -> Float): BakeRecyclerList {
        openPage(height)
        val batch = root.host.batchRegistry
        val first = nextView
        nextView += 1 + SLOTS
        batch.commit {
            batch.createView(first, HostNodeKind.List, 0)
            batch.lists.setListConfig(first, DecodedListConfig(count, 0, LIST_FLAG_DYNAMIC_HEIGHT or flags, 40f))
            batch.setFrame(first, 40f, 120f, 300f, high)
            for (i in 0 until SLOTS) {
                batch.createView(first + 1 + i, HostNodeKind.View, 0)
                slots += checkNotNull(batch.lookup(first + 1 + i))
                rows[i] = i
                draw(i)
            }
            for (i in 0 until SLOTS) batch.insertChild(first, first + 1 + i, i)
        }
        val list = batch.lookup(first) as BakeRecyclerList
        root.pageScrollView.addView(list)
        listen(list, core)
        settle()
        return list
    }

    private fun listen(list: BakeRecyclerList, choice: BakeEmptyRowChoice?) {
        shown = list
        list.emptyRows.choice = choice
        list.setBindHandlers(
            onBind = { slot, row ->
                if (!jsRuns) lost++ else if (slot == LIST_ASKS_FOR_ITEMS) { asked += if (row == LIST_NEWS_ASK) 1 else -1 } else if (slot >= slots.size) wants(slot, row) else {
                    binds++
                    rows[slot] = row
                    // As `onDispatchEvent` of the root: the lists hear of the commit when JavaScript is done.
                    if (inOneCommit) root.withDeferredListSync { root.host.batchRegistry.commit { draw(slot) } } else draw(slot)
                }
            },
            onUnbind = null,
        )
    }

    /** An ask names its last slot first. */
    private fun wants(slot: Int, row: Int) {
        if (slot >= lastNamed) wanted += slot + 1
        lastNamed = slot
        named[slot] = row
    }

    /** JavaScript makes the slots that the list asked for. */
    private fun grow() {
        root.withDeferredListSync {
            while (slots.size < (wanted.maxOrNull() ?: 0)) {
                val slot = root.host.createView(VIEW_KIND_VIEW)
                slots += slot
                rows[slots.lastIndex] = named[slots.lastIndex] ?: slots.lastIndex
                draw(slots.lastIndex)
                root.host.insertChild(checkNotNull(shown), slot, slots.lastIndex)
            }
        }
        settle()
    }

    private fun settle() = main.idleFor(Duration.ofSeconds(5))

    /** A commit of JavaScript: each slot draws its row again. */
    private fun commit() {
        for (slot in slots.indices) if (rows[slot] >= 0) draw(slot)
        root.host.flushPendingListUpdates()
        settle()
    }

    private fun isShown(list: BakeRecyclerList, row: Int) = (0 until list.childCount).any {
        list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(list.getChildAt(it))) == row
    }

    /** The rows with a height on the screen, and their tops. */
    private fun onScreen(list: BakeRecyclerList): List<Pair<Int, Int>> = (0 until list.childCount).map(list::getChildAt)
        .filter { it.height > 0 && it.top < 200 && it.bottom > 0 }
        .map { child -> list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(child)) to child.top }

    @Test
    fun theScreenFillsBehindManyEmptyRows() {
        for (empty in listOf(400, 3000)) {
            binds = 0
            val list = list(empty + 5) { if (it < empty) 0f else 100f }
            assertEquals(listOf(empty to 0, empty + 1 to 100), onScreen(list))
            assertEquals("each closed row is measured", empty, list.metrics.emptyRows)
            assertTrue("${list.childCount} views for $empty empty rows", list.childCount <= SLOTS)
            println("$empty empty rows: $binds binds")
        }
    }

    /** The core sends no frame for a slot that is as big in the other list as it was in this one. A closed row is that big too. */
    @Test
    fun aSlotThatMovesToAnotherListHasTheSizeThatTheCoreGaveIt() {
        for (high in listOf(40, 0)) {
            val from = list(40) { if (it == 0) high.toFloat() else 40f }
            val slot = slots[slots.indices.first { from.boundRowForSlotForTest(it) == 0 }]
            assertEquals("SETUP: the size of the slot", listOf(300, high), listOf(slot.width, slot.height))
            from.setBindHandlers(null, null)
            val host = root.host
            host.removeChild(from, slot)
            val to = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
            root.pageScrollView.addView(to)
            host.insertChild(to, slot, 0)
            host.setListFlags(to, LIST_FLAG_DYNAMIC_HEIGHT)
            host.setListConfig(to, 1, 50f, false)
            host.setFrame(to, 40f, 400f, 300f, 200f)
            // The end of the commit.
            host.flushPendingListUpdates()
            settle()
            assertEquals("a slot of $high", high.toFloat(), to.metrics.totalExtentDp(), 0f)
            root.pageScrollView.removeView(to)
        }
    }

    /** A slot that was 0 high shows a row that JavaScript has not drawn yet. Its place among the slots says nothing about that row. */
    @Test
    fun aSlotThatMovesInItsListSaysNothingAboutTheRowItGotLast() {
        val list = list(450) { if (it in 1..400) 0f else 100f }
        jsRuns = false
        list.scrollToDp(0f, 2000f)
        val slot = slots.indices.firstOrNull {
            val row = list.boundRowForSlotForTest(it)
            sizes[it] == 0f && row > 400 && !list.metrics.isMeasured(row)
        } ?: error("SETUP: no slot that was 0 high has a new row")
        val row = list.boundRowForSlotForTest(slot)
        root.host.insertChild(list, slots[slot], slot)
        list.syncDynamicSlotMeasurements()
        assertFalse("row $row is closed", list.metrics.isEmpty(row))
    }

    /** The page of the E2E test `list-sections`: three headers, each before 100 closed rows. No frame comes for a row that stays 0 high. */
    @Test
    fun rowsThatAreEmptyInTheFirstCommitTakeNoPlace() {
        var open = -1
        val list = listOfTheFirstCommit(3 * 101) { if (it % 101 == 0) 40f else if (it / 101 == open) 30f else 0f }
        assertEquals(listOf(0 to 0, 101 to 40, 202 to 80), onScreen(list))
        assertEquals(120f, list.metrics.totalExtentDp(), 0.1f)
        open = 1
        commit()
        assertEquals("the second section is open", listOf(0 to 0, 101 to 40, 102 to 80, 103 to 110), onScreen(list).take(4))
    }

    /** A list whose first screen stands for a while before JavaScript takes it over, with the rows 0 to 23 in the slots. */
    private fun listBeforeJavaScript(count: Int, flags: Int = 0, height: (Int) -> Float): BakeRecyclerList {
        jsRuns = false
        root.host.waitsForJs = true
        val list = try { listOfTheFirstCommit(count, flags, height = height) } finally { jsRuns = true }
        root.host.waitsForJs = false
        list.jsListens()
        settle()
        for (slot in 0 until SLOTS) {
            val row = list.boundRowForSlotForTest(slot)
            if (row >= 0) assertEquals("the row that JavaScript drew in slot $slot", row, rows[slot])
        }
        return list
    }

    @Test
    fun rowsThatGotASlotBeforeJavaScriptAreDrawn() {
        val list = listBeforeJavaScript(3 * 101) { if (it % 101 == 0) 40f else 0f }
        assertEquals(listOf(0 to 0, 101 to 40, 202 to 80), onScreen(list))
        assertEquals(120f, list.metrics.totalExtentDp(), 0.1f)
    }

    /** Without any row that is 0 high: a chat stands at its end before JavaScript runs. */
    @Test
    fun aListThatStartsAtItsEndHasItsLastRowsWhenJavaScriptRuns() {
        for (count in listOf(20, 100)) {
            val list = listBeforeJavaScript(count, LIST_FLAG_STICKY_BOTTOM) { 50f + it % 3 }
            assertEquals(count - 1, onScreen(list).last().first)
            assertEquals("the end", 200, onScreen(list).last().second + 50 + (count - 1) % 3)
        }
    }

    /** A row of 30 is 79 pixels high here and not 78.75. The closed rows keep up to 8 of them laid out above the screen. */
    @Test
    @Config(qualifiers = "w800dp-h1200dp-420dpi")
    fun theReaderStaysHoweverOftenARowAboveChangesItsHeight() {
        inOneCommit = true
        var high = 30f
        val list = listOfTheFirstCommit(200, high = 260f) { if (it < 10) 0f else if (it == 17) high else 30f }
        val density = activity.resources.displayMetrics.density
        fun top() = (0 until list.childCount).map(list::getChildAt)
            .firstOrNull { list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(it)) == 18 }?.let { it.top / density } ?: Float.NaN
        root.withDeferredListSync { root.host.applyListScrollToIndex(list, 1, 18, false) }
        settle()
        assertEquals("SETUP: row 18 is at the upper edge", 0f, top(), 0.5f)
        assertTrue("SETUP: rows above are laid out", isShown(list, 12))
        for (change in 1..40) {
            high = if (change % 2 == 1) 34f else 30f
            root.withDeferredListSync { root.host.batchRegistry.commit { for (slot in slots.indices) if (rows[slot] >= 0) draw(slot) } }
            settle()
            assertEquals("change $change", 0f, top(), 0.5f)
        }
    }

    /**
     * The end of the list is at 39.81 dp when the scroll starts, because most rows of B have no height yet, and
     * at 104 pixels. Then more rows open, and row 101 can stand at the edge: at 105 pixels.
     */
    @Test
    @Config(qualifiers = "w800dp-h1200dp-420dpi")
    fun aRowThatTheAppScrollsToStandsAtTheEdgeToThePixel() {
        inOneCommit = true
        var open = false
        val list = listOfTheFirstCommit(3 * 101, high = 260f) { if (it % 101 == 0) 40f else if (open && it / 101 == 1) 30f else 0f }
        open = true
        root.withDeferredListSync { root.host.batchRegistry.commit { for (slot in slots.indices) if (rows[slot] >= 0) draw(slot) } }
        settle()
        root.withDeferredListSync { root.host.applyListScrollToIndex(list, 1, 101, false) }
        settle()
        assertEquals("the pixels above row 101", 0, onScreen(list).toMap()[101])
    }

    @Test
    fun aSectionAboveTheReaderOpensAndClosesOnAScreenOfOnePixelForEachDp() = aSectionAboveTheReaderOpensAndCloses()

    @Test
    @Config(qualifiers = "w800dp-h1200dp-420dpi")
    fun aSectionAboveTheReaderOpensAndClosesWhereAPixelIsNoWholeDp() = aSectionAboveTheReaderOpensAndCloses()

    /** A list rarely stands at the edge of a row: here one pixel of the row above B is on the screen, 0.38 dp. */
    @Test
    @Config(qualifiers = "w800dp-h1200dp-420dpi")
    fun aSectionWithOnePixelOnTheScreenOpensAndClosesAboveTheReader() = aSectionAboveTheReaderOpensAndCloses(pixels = 1)

    /** The pixel is 0.67 dp. */
    @Test
    @Config(qualifiers = "w800dp-h1200dp-hdpi")
    fun aSectionWithOnePixelOnAScreenOfFewPixelsOpensAndClosesAboveTheReader() = aSectionAboveTheReaderOpensAndCloses(pixels = 1)

    /** The third test of the E2E test `list-sections`, with its sizes. B begins [pixels] below the upper edge. */
    private fun aSectionAboveTheReaderOpensAndCloses(pixels: Int = 0) {
        inOneCommit = true
        var open = setOf<Int>()
        val list = listOfTheFirstCommit(3 * 101, high = 260f) { if (it % 101 == 0) 40f else if (it / 101 in open) 30f else 0f }
        val density = activity.resources.displayMetrics.density
        fun show(sections: Set<Int>) {
            open = sections
            root.withDeferredListSync { root.host.batchRegistry.commit { for (slot in slots.indices) if (rows[slot] >= 0) draw(slot) } }
            settle()
        }
        fun check(what: String) {
            val tops = (0 until list.childCount).map(list::getChildAt).filter { it.height > 0 }.associate { child ->
                list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(child)) to child.top / density
            }
            val high = (1..100).count { !list.metrics.isEmpty(it) }
            println("$density, $what: offset ${list.currentScrollOffsetDp().second}, $high rows of A with a height, tops $tops")
            assertEquals("$density, $what: the pixels above B", pixels, onScreen(list).toMap()[101])
            for ((row, top) in listOf(102 to 40f, 103 to 70f)) assertEquals("$density, $what: row $row", top, tops[row] ?: Float.NaN, 1f)
        }
        show(setOf(1))
        root.withDeferredListSync { root.host.applyListScrollToIndex(list, 1, 101, false) }
        settle()
        if (pixels > 0) {
            list.scrollToDp(0f, 40f - pixels / density)
            settle()
        }
        check("at B")
        repeat(3) { round ->
            show(setOf(0, 1))
            check("A open, round $round")
            show(setOf(1))
            check("A closed, round $round")
        }
    }

    @Test
    fun aRunOf400EmptyRowsBindsAtMostThePool() {
        val list = list(450) { if (it in 20 until 420) 0f else 100f }
        for (row in 0 until 450) list.metrics.recordMeasuredExtent(row, height(row), 0f)
        list.scrollToDp(0f, 1700f)
        settle()
        binds = 0
        list.scrollToDp(0f, 1950f)
        settle()
        assertEquals(listOf(19 to -50, 420 to 50, 421 to 150), onScreen(list))
        assertTrue("$binds binds", binds in 1..SLOTS)
    }

    @Test
    fun aListWithoutEmptyRowsHasEachRowAsAnItemAndAsksForNothing() {
        val list = list(400) { 100f }
        assertEquals(0, asked)
        choices = 0
        for (offset in 0..2000 step 50) list.scrollToDp(0f, offset.toFloat())
        settle()
        assertEquals("the core is not asked", 0, choices)
        assertEquals(400, list.adapter!!.itemCount)
        assertEquals(null, list.metrics.shownRows)
    }

    @Test
    fun aNewViewAsksAgainAndSoDoesOneThatWasThereBeforeJavaScript() {
        repeat(2) { made ->
            asked = 0
            // 15 headers and 15 closed sections on the screen need 30 slots.
            val list = list(15 * 101) { if (it % 101 == 0) 13f else 0f }
            assertEquals("view $made", 1 to listOf(30), asked to wanted)
            commit()
            assertEquals("a view asks once", 1 to listOf(30), asked to wanted)
            list.emptyRows.jsListens()
            settle()
            assertEquals("JavaScript heard nothing before", 2 to listOf(30, 30), asked to wanted)
        }
        asked = 0
        list(400) { 100f }.emptyRows.jsListens()
        settle()
        assertEquals("a list without empty rows", 0, asked)
    }

    /** Which section is open is state of the app: no row gets another item. */
    @Test
    fun aClosedSectionOpensAndCloses() {
        for (flags in listOf(0, LIST_FLAG_INVERTED)) for (opened in listOf(0, 2)) {
            var open = -1
            val list = list(3 * 101, flags) { if (it % 101 == 0) 30f else if (it / 101 == open) 40f else 0f }
            assertEquals(90f, list.metrics.totalExtentDp(), 0.1f)
            open = opened
            commit()
            assertTrue("$flags: section $opened stays closed", list.metrics.totalExtentDp() > 90f)
            open = -1
            commit()
            val left = (0 until 303).filter { it % 101 != 0 && !list.metrics.isEmpty(it) }
            println("$flags: section $opened, offset ${list.currentScrollOffsetDp().second}, still open $left, with a slot ${left.filter { it in rows }}")
            assertEquals("$flags: section $opened closes with one commit", 90f, list.metrics.totalExtentDp(), 0.1f)
        }
    }

    /** A fling can move the list by almost its own height in one frame. */
    @Test
    fun closedRowsThatOpenAboveTheReaderAreAllSeenOnTheWayUp() {
        var open = false
        val list = list(433) { if (it !in 3 until 403) 100f else if (open) 40f else 0f }
        // The first scroll measures the closed rows, and row 3 leaves its estimate above the reader then.
        repeat(2) {
            list.scrollToDp(0f, 350f)
            settle()
        }
        assertEquals("SETUP", listOf(403 to -50, 404 to 50, 405 to 150), onScreen(list))
        open = true
        repeat(5) { commit() }
        assertEquals("the reader stays", 50, onScreen(list).toMap()[404])
        // The first step takes row 404 off the screen.
        val seen = onScreen(list).map { it.first }.toSortedSet()
        var steps = 0
        while (list.currentScrollOffsetDp().second > 0f && steps++ < 300) {
            list.scrollBy(0, -150)
            settle()
            seen += onScreen(list).map { it.first }
            assertTrue("${list.childCount} views", list.childCount <= SLOTS)
        }
        assertEquals("rows never seen", emptyList<Int>(), (0..404).filter { it !in seen })
        assertEquals("JavaScript can stop", 0, asked)
    }

    /** The same from its end: there the lower edge stays, and the reader comes back down to the start. */
    @Test
    fun closedRowsThatOpenBelowTheReaderOfAnInvertedListAreAllSeenOnTheWayDown() {
        var open = false
        val list = list(433, LIST_FLAG_INVERTED) { if (it !in 3 until 403) 100f else if (open) 40f else 0f }
        repeat(2) {
            list.scrollToDp(0f, list.metrics.maxScrollDp() - 350f)
            settle()
        }
        assertEquals("SETUP", listOf(405 to -50, 404 to 50, 403 to 150), onScreen(list))
        open = true
        repeat(5) { commit() }
        assertEquals("the reader stays", 50, onScreen(list).toMap()[404])
        val seen = onScreen(list).map { it.first }.toSortedSet()
        var steps = 0
        while (list.currentScrollOffsetDp().second < list.metrics.maxScrollDp() && steps++ < 300) {
            list.scrollBy(0, 150)
            settle()
            seen += onScreen(list).map { it.first }
        }
        assertEquals("rows never seen", emptyList<Int>(), (0..404).filter { it !in seen })
    }

    @Test
    fun aClosedSectionBesideTheScreenTakesOneSlotAndNoBindForEachRowThatScrollsBy() {
        val list = list(500) { if (it in 3 until 403) 0f else 40f }
        repeat(2) {
            list.scrollToDp(0f, 130f)
            settle()
        }
        assertEquals("SETUP: the closed rows are above", 403 to -10, onScreen(list).first())
        assertEquals("one closed row has a slot", 1, rows.distinct().count { it in 3 until 403 && isShown(list, it) })
        binds = 0
        repeat(12) {
            list.scrollBy(0, 10)
            settle()
        }
        assertTrue("$binds binds for 3 rows", binds <= 4)
    }

    @Test
    fun anEmptyRowWithoutASlotOpensWhenItGetsAnotherItem() {
        var open = -1
        val list = list(405) { if (it == open) 50f else if (it < 400) 0f else 100f }
        assertEquals("it asks JavaScript once", 1, asked)
        assertTrue("SETUP: row 200 has no slot", 200 !in rows)
        open = 200
        commit()
        assertEquals("nobody said so", listOf(400 to 0, 401 to 100), onScreen(list))
        root.host.applyListItems(list, intArrayOf(200, 201))
        settle()
        assertEquals(listOf(200 to 0, 400 to 50, 401 to 150), onScreen(list))
    }

    @Test
    fun aListWithoutEmptyRowsAnyMoreAsksForNothing() {
        var closed = true
        val list = list(100) { if (closed && it in 1..60) 0f else 100f }
        assertEquals(1 to emptyList<Int>(), asked to wanted)
        closed = false
        repeat(5) { commit() }
        for (offset in 0..6000 step 100) {
            list.scrollToDp(0f, offset.toFloat())
            settle()
        }
        val left = (0 until 100).filter { list.metrics.isEmpty(it) }
        assertEquals("rows still closed, ${list.metrics.markedRows} of them marked", emptyList<Int>(), left)
        assertEquals("JavaScript hears that it can stop", 0, asked)
    }

    /** 17 headers and 17 closed sections are on the screen. */
    @Test
    fun aHeaderOnTheScreenHasASlotBeforeAnyClosedSection() {
        val list = list(60 * 11) { if (it % 11 == 0) 12f else 0f }
        for (offset in listOf(0f, 240f, 480f, 0f)) {
            list.scrollToDp(0f, offset)
            settle()
            val headers = onScreen(list)
            assertTrue("$offset: ${headers.size} headers", headers.size in 17..18 && headers.all { (row, _) -> row % 11 == 0 })
            val bare = headers.filter { (row, _) -> row !in rows }
            assertTrue("$offset: no slot for $bare", bare.isEmpty())
        }
        assertTrue("each ask is for more slots than the one before: $wanted", wanted.isNotEmpty() && wanted.zipWithNext().all { (one, next) -> one < next })
    }

    /**
     * 16 headers in view with 15 sections between them, and one slot tells of each section when it opens: 31. The
     * most: also the 16 sections up to a viewport away, when the list knows that they are closed, and one more header
     * and section at each edge.
     */
    @Test
    fun closedSectionsGetASlotEachAndNotOneForEachRow() {
        val list = list(100 * 50) { if (it % 50 == 0) 13f else 0f }
        repeat(10) { grow() }
        val asks = wanted.toList()
        repeat(3) { grow() }
        assertEquals("the asks end", asks, wanted)
        assertTrue("${slots.size} slots, $asks", slots.size in 31..51)
        val bare = onScreen(list).filter { (row, _) -> row !in rows }
        assertEquals("no slot", emptyList<Pair<Int, Int>>(), bare)
    }

    /** Of rows without a height more and more fit into the view. The list looks at all of them with the slots it has. */
    @Test
    fun rowsOfHeight0AskForNoSlots() {
        val list = list(10_000) { 0f }
        repeat(3) { commit() }
        assertEquals("each row was looked at", 10_000, list.metrics.emptyRows)
        assertEquals(emptyList<Int>(), wanted)
    }

    /** By the estimate more rows are in view than there are slots. The ones that have a slot say that 2 are. */
    @Test
    fun anEstimateThatIsTooLowAsksForNothing() {
        openPage { 100f }
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        for (i in 0 until SLOTS) slots += host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) }
        listen(list, core)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 400, 5f, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        settle()
        assertEquals(listOf(0 to 0, 1 to 100), onScreen(list))
        assertEquals(emptyList<Int>(), wanted)
    }

    /** The public docs ask for six slots for each header on the screen, also one that is cut off: at most 4 here. */
    @Test
    fun sixSlotsForEachHeaderOnTheScreenAreEnough() {
        var open = -1
        val list = list(60 * 11) { if (it % 11 == 0) 70f else if (it / 11 == open) 40f else 0f }
        for (offset in 0..1400 step 25) {
            list.scrollToDp(0f, offset.toFloat())
            settle()
            assertTrue("SETUP: $offset", onScreen(list).size in 3..4)
            assertEquals("$offset: every section has a slot", emptyList<Int>(), wanted)
        }
        // The last section whose rows are on the screen. No row below the screen has its own height yet.
        assertEquals("SETUP: its header, and the next one", listOf(21 * 11 to 70, 22 * 11 to 140), onScreen(list).takeLast(2))
        open = 21
        repeat(5) { commit() }
        assertEquals("each section above is closed", 21 * 70f, list.metrics.rowTopDp(21 * 11), 0.1f)
        assertEquals("its header stays", 21 * 11 to 70, onScreen(list).first { (row, _) -> row == 21 * 11 })
        assertTrue("it opens: ${onScreen(list)}", onScreen(list).any { (row, _) -> row / 11 == 21 && row % 11 != 0 })
        assertEquals(emptyList<Int>(), wanted)
    }

    /** A chat with a closed section, whose last row grows with each change. */
    @Test
    fun aRowThatStreamsLeavesAClosedSectionAlone() {
        var last = 20f
        val list = list(405) { if (it == 404) last else if (it < 400) 0f else 50f }
        val shown = list.metrics.shownRows
        binds = 0
        choices = 0
        repeat(50) {
            last += 1f
            root.host.applyListItems(list, intArrayOf(404, 405))
            commit()
        }
        assertEquals(listOf(0, 0, 0), listOf(binds, choices, list.metrics.markedRows))
        assertTrue("the same items", shown === list.metrics.shownRows)
        assertEquals(270f, list.metrics.totalExtentDp(), 0.1f)
    }

    @Test
    fun rowsThatComeAndGoLeaveTheItemsRight() {
        for (flags in listOf(0, LIST_FLAG_INVERTED)) {
            val data = (0 until 60).map { if (it % 10 == 0) 80f else 0f }.toMutableList()
            val list = list(60, flags) { data.getOrElse(it) { 0f } }
            fun check(what: String) {
                commit()
                // Each row was on the screen once.
                var offset = 0f
                do {
                    list.scrollToDp(0f, offset)
                    settle()
                    offset += 100f
                } while (offset < list.metrics.maxScrollDp() + 100f)
                assertEquals("$flags, $what", data.sum(), list.metrics.totalExtentDp(), 0.1f)
                val end = if (flags == 0) list.metrics.maxScrollDp() else 0f
                list.scrollToDp(0f, end)
                settle()
                val far = onScreen(list).let { if (flags == 0) it.last() else it.first() }
                assertEquals("$flags, $what", data.indexOfLast { it > 0f }, far.first)
            }
            check("at first")
            data += listOf(0f, 0f, 70f)
            root.host.setListConfig(list, data.size, 50f, false)
            check("rows at the end")
            data.subList(5, 25).clear()
            data.add(3, 60f)
            list.applyRows(BakeListRows(1, intArrayOf(3, 0, 1, 5, 20, 0), 0, 0), data.size)
            check("rows in front")
            while (data.size > 12) data.removeAt(data.lastIndex)
            root.host.setListConfig(list, data.size, 50f, false)
            check("fewer rows")
        }
    }

    @Test
    fun theChangesTurnTheOldItemsIntoTheNewOnes() {
        val random = Random(1162)
        repeat(2000) {
            val inverted = it % 2 == 1
            fun some() = (0 until 12).filter { random.nextBoolean() }.toIntArray()
            val (old, next) = some() to some()
            fun items(rows: IntArray) = if (inverted) rows.reversed() else rows.toList()
            val items = items(old).toMutableList<Int?>()
            val kept = old.toSet() intersect next.toSet()
            tellShownRows(old, next, inverted, object : ListUpdateCallback {
                override fun onInserted(position: Int, count: Int) = repeat(count) { items.add(position, null) }
                override fun onRemoved(position: Int, count: Int) = repeat(count) { items.removeAt(position) }
                override fun onMoved(from: Int, to: Int) = error("no row moves")
                override fun onChanged(position: Int, count: Int, payload: Any?) = error("no row changes")
            })
            assertEquals("${old.toList()} to ${next.toList()}", items(next).map { row -> row.takeIf { it in kept } }, items)
        }
    }

    /** The choice of this test is the one of the core. */
    @Test
    fun theRuleIsTheTable() {
        val table = JSONObject(File("../../../docs/design/list-place/empty-rows.json").readText()).getJSONArray("cases")
        fun JSONArray.ints() = List(length()) { getInt(it) }
        for (case in (0 until table.length()).map(table::getJSONObject)) {
            val runs = case.getJSONArray("runs").let { all -> List(all.length()) { all.getJSONArray(it) } }
                .map { Run(it.getInt(0) until it.getInt(1), it.getDouble(2).toFloat(), it.getString(3) == "end") }
            val chosen = rule(runs, case.getJSONArray("marked").ints().toSet(), case.getInt("limit"))
            assertEquals(case.getString("name"), case.getJSONArray("chosen").ints(), chosen)
        }
    }

    private companion object {
        const val SLOTS = 24
        const val MOST_SLOTS = 400
    }
}
