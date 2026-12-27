package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.view.animation.TranslateAnimation
import android.widget.FrameLayout
import com.bakenative.batch.AndroidBatchRegistry
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.DecodedTransform2D
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A flat group draws into the recording of the group around it. The owner is the group at the end of that chain:
 * it is not flat, or its parent is another kind of view, or it has a transform, an opacity or an animation. Android
 * keeps recordings between frames, so every change in the chain has to make the owner record again. Android's own
 * calls (`addView`, `removeView`, `layout`, `setVisibility`) do not go through `View.invalidate()`.
 *
 * The pictures come from the kept recordings of a window with hardware acceleration. In a software window
 * Android draws everything in the changed area again, and none of this can go wrong.
 *
 * FlatPaintRedrawTest runs the cases in Robolectric, FlatPaintRedrawDeviceTest on a device.
 */
abstract class FlatPaintCases {
    /** A visible activity without content of its own. */
    protected abstract fun open(): Activity

    /** Runs [work] on the main thread, at once if this is the main thread. */
    protected abstract fun main(work: () -> Unit)

    /** What the window shows after its next frames. It orders no redraw. */
    protected abstract fun window(activity: Activity): Bitmap

    /** Counts how often a child asks for a new recording of itself. */
    private class Page(context: Context) : BakeView(context) {
        var signals = 0

        override fun onDescendantInvalidated(child: View, target: View) {
            if (child === target) signals++
            super.onDescendantInvalidated(child, target)
        }
    }

    private class Swatch(context: Context) : View(context) {
        var color = Color.RED

        override fun onDraw(canvas: Canvas) {
            // The groups do not clip their children.
            canvas.clipRect(0, 0, width, height)
            canvas.drawColor(color)
        }
    }

    private lateinit var activity: Activity
    private lateinit var page: Page
    private lateinit var owner: BakePaintGroup

    @Before fun openThePage() {
        activity = open()
        main {
            page = Page(activity).apply { applyFrame(0, 0, 200, 200) }
            activity.setContentView(page)
            owner = group(page, 0, 0, 200, 200, Color.WHITE, flat = false)
        }
        picture()
        assertTrue("SETUP: the window keeps recordings", page.isHardwareAccelerated)
    }

    private fun group(l: Int, t: Int, r: Int, b: Int, color: Int = 0, flat: Boolean = true) = BakePaintGroup(activity).apply {
        applyFrame(l, t, r, b)
        paint(color)
        flatPaint = flat
    }

    private fun BakeView.paint(color: Int) = applyVisual(color, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)

    private fun group(parent: ViewGroup, l: Int, t: Int, r: Int, b: Int, color: Int = 0, flat: Boolean = true): BakePaintGroup {
        lateinit var view: BakePaintGroup
        main { view = group(l, t, r, b, color, flat).also(parent::addView) }
        return view
    }

    private fun picture(): Bitmap {
        val at = IntArray(2)
        val window = window(activity)
        main { page.getLocationInWindow(at) }
        return Bitmap.createBitmap(window, at[0], at[1], page.width, page.height)
    }

    private fun redrawAll(view: View) {
        view.invalidate()
        if (view is ViewGroup) for (i in 0 until view.childCount) redrawAll(view.getChildAt(i))
    }

    /** After [change], and [framesLater] pictures, the kept recordings show what a page shows that draws everything again. */
    private fun assertShown(framesLater: Int = 0, change: () -> Unit) {
        val before = picture()
        main(change)
        repeat(framesLater) { picture() }
        val kept = picture()
        main { redrawAll(page) }
        val fresh = picture()
        assertFalse("SETUP: the change can be seen", fresh.sameAs(before))
        assertFalse("the page still shows the picture from before the change", kept.sameAs(before))
        assertTrue("the page shows the change", kept.sameAs(fresh))
    }

    @Test fun aViewThatOrdersNoRedrawKeepsItsOldPicture() {
        lateinit var swatch: Swatch
        main { swatch = Swatch(activity).also(owner::addView).apply { layout(10, 10, 60, 60) } }
        val before = picture()
        main { swatch.color = Color.BLUE }
        assertTrue("SETUP: the recordings are kept between two pictures", picture().sameAs(before))
        main { swatch.invalidate() }
        assertFalse(picture().sameAs(before))
    }

    @Test fun aViewWithItsOwnRecordingInAFlatGroupIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        lateinit var swatch: Swatch
        assertShown { swatch = Swatch(activity).also(row::addView).apply { layout(0, 0, 40, 40) } }
        assertShown {
            swatch.color = Color.BLUE
            swatch.invalidate()
        }
        assertShown { swatch.layout(0, 0, 60, 30) }
        assertShown { row.removeView(swatch) }
    }

    @Test fun aNewColorIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 0, 40, 40, Color.RED, flat)
            assertShown { view.paint(Color.BLUE) }
            assertShown { row.removeView(view) }
        }
        assertShown { row.paint(Color.GREEN) }
    }

    @Test fun aNewOrderIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(true, false)) {
            val below = group(row, 0, 0, 40, 40, Color.RED, flat)
            val above = group(row, 20, 0, 60, 40, Color.BLUE, flat)
            assertShown { row.move(above, 0) }
            assertShown { row.move(above, 1) }
            assertShown {
                row.removeView(below)
                row.removeView(above)
            }
        }
    }

    @Test fun aNewScrollOffsetIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 20, 40, 40, Color.RED, flat)
            assertShown { row.scrollTo(0, 15) }
            assertShown { row.scrollTo(0, 0) }
            assertShown { row.removeView(view) }
        }
    }

    @Test fun anInsertedFlatViewIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        assertShown { group(row, 0, 0, 40, 40, Color.RED) }
    }

    @Test fun anInsertedViewWithItsOwnRecordingIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        assertShown { group(row, 0, 0, 40, 40, Color.RED, flat = false) }
    }

    @Test fun aChangeSomeFlatLevelsDeepIsPainted() {
        var row = group(owner, 10, 10, 110, 60)
        for (level in 2..3) {
            row = group(row, 5, 5, 95, 45)
            lateinit var view: BakeView
            assertShown { view = group(row, 0, 0, 30, 30, Color.RED) }
            assertShown { view.applyFrame(0, 0, 50, 20) }
            assertShown { view.paint(Color.BLUE) }
            assertShown { row.removeView(view) }
        }
    }

    /** As a composer that shows Stop, and Send after the first letter. */
    @Test fun aButtonThatReplacesAnotherOneIsPainted() {
        fun button(color: Int) = group(0, 0, 50, 50, flat = false).also { group(group(it, 5, 5, 45, 45, color), 10, 10, 30, 30, Color.BLACK) }
        val row = group(owner, 10, 10, 160, 60)
        lateinit var stop: View
        main { stop = button(Color.RED).also(row::addView) }
        assertShown {
            row.removeView(stop)
            row.addView(button(Color.BLUE))
        }
    }

    @Test fun aRemovedViewIsGone() {
        val row = group(owner, 10, 10, 110, 60)
        val views = listOf(group(row, 0, 0, 40, 40, Color.RED), group(row, 50, 0, 90, 40, Color.BLUE, flat = false))
        for (view in views) assertShown { row.removeView(view) }
    }

    @Test fun aNewFrameIsPainted() {
        val row = group(owner, 10, 10, 160, 110)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 0, 40, 40, Color.RED, flat)
            assertShown { view.applyFrame(0, 0, 80, 30) }
            assertShown { view.applyFrame(30, 20, 110, 50) }
            assertShown { row.removeView(view) }
        }
        val view = group(row, 0, 0, 40, 40, Color.RED)
        assertShown { row.applyFrame(20, 40, 170, 140) }
        assertShown { view.applyFrame(0, 0, 60, 60) }
    }

    @Test fun visibilityIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 0, 40, 40, Color.RED, flat)
            for (hidden in listOf(View.INVISIBLE, View.GONE)) {
                assertShown { view.visibility = hidden }
                assertShown { view.visibility = View.VISIBLE }
            }
            assertShown { row.removeView(view) }
        }
    }

    @Test fun aViewThatGoesToAnotherParentIsPaintedThereOnly() {
        val flat = group(owner, 10, 10, 90, 60)
        val own = group(owner, 100, 10, 180, 60, flat = false)
        val view = group(flat, 0, 0, 40, 40, Color.RED)
        assertShown { own.adopt(view, flat, 0) }
        assertShown { flat.adopt(view, own, 0) }
        assertShown {
            flat.removeView(view)
            own.addView(view)
        }
        assertShown {
            own.removeView(view)
            flat.addView(view)
        }
    }

    @Test fun aFlatGroupThatGetsAndLosesItsOwnRecordingIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(false, true, false, true)) {
            main { row.flatPaint = flat }
            lateinit var view: View
            assertShown { view = group(row, 0, 0, 40, 40, Color.RED) }
            assertShown { row.removeView(view) }
        }
    }

    /** Android passes nothing on from a view without a size. Its children can still be seen. */
    private fun assertAnEmptyGroupShowsItsChildren(empty: BakePaintGroup) {
        for (flat in listOf(true, false)) {
            lateinit var view: BakeView
            assertShown { view = group(empty, 0, 0, 40, 40, Color.RED, flat) }
            assertShown { view.applyFrame(0, 0, 60, 30) }
            assertShown { view.paint(Color.BLUE) }
            assertHiddenAndShown(view)
            assertShown { empty.removeView(view) }
        }
    }

    private fun assertHiddenAndShown(view: View) {
        for (hidden in listOf(View.INVISIBLE, View.GONE)) {
            assertShown { view.visibility = hidden }
            assertShown { view.visibility = View.VISIBLE }
        }
    }

    @Test fun aChangeInAFlatGroupWithoutASizeIsPainted() = assertAnEmptyGroupShowsItsChildren(group(owner, 10, 10, 10, 10))

    @Test fun aChangeInAnyGroupWithoutASizeIsPainted() =
        assertAnEmptyGroupShowsItsChildren(group(owner, 10, 10, 10, 10, flat = false))

    @Test fun aChangeInAGroupWithoutASizeInAnotherOneIsPainted() {
        for (outer in listOf(true, false)) for (inner in listOf(true, false)) {
            val around = group(owner, 10, 10, 10, 10, flat = outer)
            val empty = group(around, 0, 0, 0, 0, flat = inner)
            assertAnEmptyGroupShowsItsChildren(empty)
            val view = group(empty, 0, 0, 40, 40, Color.RED)
            assertHiddenAndShown(empty)
            assertShown { empty.removeView(view) }
        }
    }

    /** A closed modal is a hidden view, and often the only child of the view around it. */
    @Test fun aModalThatOpensAndClosesInAGroupWithoutASizeIsPainted() {
        for (flat in listOf(true, false)) {
            val empty = group(owner, 10, 10, 10, 10, flat = flat)
            lateinit var modal: BakeModalView
            main { modal = BakeModalView(activity).also(empty::addView).apply { applyFrame(0, 0, 60, 60) } }
            val panel = group(modal, 0, 0, 40, 40, Color.RED)
            assertHiddenAndShown(modal)
            assertShown { modal.removeView(panel) }
        }
    }

    @Test fun manyInsertsAskTheOwnerOnce() {
        val row = group(owner, 0, 0, 200, 200)
        picture()
        main {
            page.signals = 0
            repeat(60) { group(row, 0, it * 3, 100, it * 3 + 2, Color.RED) }
        }
        assertEquals("new recordings the owner asked for", 1, page.signals)
    }

    @Test fun aChangeBelowAnotherRecordingLeavesTheOwnerAlone() {
        val row = group(owner, 0, 0, 200, 200)
        lateinit var plain: BakeView
        main { plain = BakeView(activity).apply { applyFrame(100, 0, 190, 90) }.also(row::addView) }
        for (between in listOf(group(row, 0, 0, 90, 90, flat = false), plain)) {
            val leaf = group(between, 0, 0, 40, 40, Color.RED)
            picture()
            main {
                page.signals = 0
                leaf.applyFrame(0, 0, 50, 40)
                leaf.invalidate()
            }
            assertEquals("new recordings the owner asked for", 0, page.signals)
        }
    }

    /** Only a [BakePaintGroup] draws a flat child into itself. Below any other parent the flat group is the owner. */
    private fun assertAFlatGroupIsPaintedBelow(container: ViewGroup) {
        main {
            page.addView(container)
            if (container is BakeView) container.applyFrame(10, 10, 160, 110) else container.layout(10, 10, 160, 110)
        }
        var row = group(container, 0, 0, 150, 100)
        for (level in 1..2) {
            for (flat in listOf(true, false)) {
                lateinit var view: BakeView
                assertShown { view = group(row, 0, 0, 40, 40, Color.RED, flat) }
                assertShown { view.applyFrame(0, 0, 60, 60) }
                assertShown { view.paint(Color.BLUE) }
                assertShown { row.removeView(view) }
            }
            row = group(row, 5, 5, 145, 95)
        }
    }

    /** The page of an app is a scroll view. */
    @Test fun aChangeInAFlatGroupBelowAScrollViewIsPainted() = assertAFlatGroupIsPaintedBelow(BakeScroll(activity))

    @Test fun aChangeInAFlatGroupBelowAModalIsPainted() = assertAFlatGroupIsPaintedBelow(BakeModalView(activity))

    @Test fun aChangeInAFlatGroupBelowAnotherBakeViewIsPainted() = assertAFlatGroupIsPaintedBelow(BakeView(activity))

    /** As the row of a list, or a root in a view of the app around it. */
    @Test fun aChangeInAFlatGroupBelowAViewOfAndroidIsPainted() = assertAFlatGroupIsPaintedBelow(FrameLayout(activity))

    /** A flat view with a transform, an opacity or an animation has its own recording for that time. */
    private fun assertItsOwnRecordingForAWhileIsPainted(start: (View) -> Unit, end: (View) -> Unit, framesLater: Int = 0) {
        val row = group(owner, 10, 10, 160, 110)
        val view = group(row, 0, 0, 40, 40, Color.RED)
        repeat(2) {
            lateinit var child: BakeView
            assertShown(framesLater) { start(view) }
            assertShown { child = group(view, 0, 0, 20, 20, Color.BLUE) }
            assertShown { child.applyFrame(0, 0, 30, 30) }
            assertShown { end(view) }
            assertShown { view.removeView(child) }
        }
    }

    @Test fun aFlatViewThatMovesAndComesBackIsPainted() =
        assertItsOwnRecordingForAWhileIsPainted({ it.translationX = 20f }, { it.translationX = 0f })

    @Test fun aFlatViewThatGrowsAndShrinksIsPainted() =
        assertItsOwnRecordingForAWhileIsPainted({ it.scaleX = 2f }, { it.scaleX = 1f })

    @Test fun aFlatViewThatFadesAndComesBackIsPainted() =
        assertItsOwnRecordingForAWhileIsPainted({ it.alpha = 0.5f }, { it.alpha = 1f })

    /** Android shows a started animation in the second picture, also of a plain view without our code. */
    @Test fun aFlatViewWithAnAnimationIsPainted() = assertItsOwnRecordingForAWhileIsPainted(
        { it.startAnimation(TranslateAnimation(20f, 20f, 0f, 0f).apply { fillAfter = true }) },
        { it.clearAnimation() },
        framesLater = 1,
    )

    /** Counts how often the group around it is recorded, because a flat view is drawn by each recording. */
    private class Probe(context: Context) : BakeView(context) {
        var recordings = 0

        init {
            flatPaint = true
        }

        override fun draw(canvas: Canvas) {
            recordings++
            super.draw(canvas)
        }
    }

    private fun recordingsOfTheOwner(frames: Int, owner: BakePaintGroup = this.owner, change: (Int) -> Unit): Int {
        lateinit var probe: Probe
        lateinit var swatch: Swatch
        main {
            probe = Probe(activity).apply { applyFrame(190, 190, 191, 191) }.also(owner::addView)
            swatch = Swatch(activity).also(owner::addView).apply { layout(192, 190, 193, 191) }
        }
        picture()
        // The first frame that passes the owner by gives each of its children a recording, also a flat one.
        main { swatch.invalidate() }
        picture()
        assertTrue("SETUP: the probe sees a recording", probe.recordings > 0)
        probe.recordings = 0
        repeat(frames) {
            main { change(it) }
            picture()
        }
        return probe.recordings
    }

    @Test fun aFrameWithSixtyUpdatesRecordsTheOwnerOnce() {
        val row = group(owner, 0, 0, 180, 180)
        val views = List(60) { group(row, 0, it * 3, 100, it * 3 + 2, Color.RED) }
        val recordings = recordingsOfTheOwner(frames = 10) { frame ->
            views.forEachIndexed { i, view ->
                view.applyFrame(0, i * 3, 100 + frame + 1, i * 3 + 2)
                view.applyVisual(Color.rgb(frame, i, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)
            }
        }
        assertEquals("recordings of the owner in 10 frames", 10, recordings)
    }

    @Test fun manyInsertsBelowAScrollViewRecordTheOwnerOnce() {
        val scroll = BakeScroll(activity)
        main { scroll.also(page::addView).applyFrame(0, 0, 200, 200) }
        val top = group(scroll, 0, 0, 200, 400)
        val row = group(top, 0, 0, 180, 180)
        val recordings = recordingsOfTheOwner(frames = 1, owner = top) {
            repeat(60) { group(row, 0, it * 3, 100, it * 3 + 2, Color.RED) }
        }
        assertEquals("recordings of the owner in 1 frame", 1, recordings)
    }

    @Test fun aScrollRecordsNoFlatGroupAgain() {
        val scroll = BakeScroll(activity)
        main { scroll.also(page::addView).applyFrame(0, 0, 200, 200) }
        val top = group(scroll, 0, 0, 200, 400)
        group(group(top, 0, 0, 180, 180), 0, 0, 40, 40, Color.RED)
        val recordings = recordingsOfTheOwner(frames = 20, owner = top) { frame -> scroll.scrollTo(0, frame + 1) }
        assertEquals("SETUP: the content moved", 20, scroll.scrollY)
        assertEquals("recordings of the owner in 20 frames", 0, recordings)
    }

    /** As a sticky header: it stays flat, and each frame of the scroll moves it. */
    @Test fun aFlatViewThatMovesLeavesTheOwnerAlone() {
        val view = group(owner, 0, 0, 40, 40, Color.RED)
        main { view.translationY = 1f }
        val recordings = recordingsOfTheOwner(frames = 20) { frame -> view.translationY = frame + 2f }
        assertEquals("recordings of the owner in 20 frames", 0, recordings)
    }

    private fun host(root: BakeView) = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    ).also { it.rootViewProvider = { root } }

    @Test fun aListThatScrollsLeavesTheOwnerAlone() {
        lateinit var list: BakeRecyclerList
        lateinit var leaves: List<BakePaintGroup>
        main {
            val host = host(owner)
            list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
            host.insertChild(owner, list, 0)
            leaves = List(8) { i ->
                val slot = host.createView(VIEW_KIND_VIEW) as BakePaintGroup
                slot.flatPaint = true
                host.insertChild(list, slot, i)
                group(slot, 0, 0, 100, 40, Color.RED)
            }
            host.setListConfig(list, 40, 50f, false)
            host.setFrame(list, 0f, 0f, 180f, 180f)
        }
        picture()
        val start = list.computeVerticalScrollOffset()
        val recordings = recordingsOfTheOwner(frames = 20) { frame ->
            list.scrollBy(0, 30)
            for (leaf in leaves) {
                leaf.applyFrame(0, 0, 60 + frame, 40)
                leaf.visibility = if (frame % 2 == 0) View.INVISIBLE else View.VISIBLE
            }
        }
        assertTrue("SETUP: the list scrolled", list.computeVerticalScrollOffset() > start)
        assertEquals("recordings of the owner in 20 frames", 0, recordings)
    }

    private fun recordingsInDirectWrites(write: (AndroidBatchRegistry, Int) -> Unit): Int {
        lateinit var batch: AndroidBatchRegistry
        main {
            batch = host(owner).batchRegistry
            batch.commit {
                batch.createView(2, HostNodeKind.View, 0)
                batch.insertChild(1, 2, 0)
                batch.setFrame(2, 0f, 0f, 60f, 60f)
                batch.applyPaint(2, DecodedPaint(bgArgb = Color.RED, opacity = 1f, flat = true))
                batch.createView(3, HostNodeKind.View, 0)
                batch.insertChild(2, 3, 0)
                batch.setFrame(3, 0f, 0f, 30f, 30f)
                batch.applyPaint(3, DecodedPaint(bgArgb = Color.BLUE, opacity = 1f, flat = true))
            }
            // The first write gives the view its own recording.
            batch.setTransformDirect(2, DecodedTransform2D(a = 1f, d = 1f, tx = 1f), 0f, 0f)
        }
        return recordingsOfTheOwner(frames = 20) { frame -> write(batch, frame) }
    }

    @Test fun directTransformsLeaveTheOwnerAlone() {
        val recordings = recordingsInDirectWrites { batch, frame ->
            batch.setTransformDirect(2, DecodedTransform2D(a = 1f, d = 1f, tx = frame + 2f), 0f, 0f)
        }
        assertEquals("recordings of the owner in 20 frames", 0, recordings)
    }

    /** The view blends itself ([BakeAlphaLogic]), and for such a view Android marks the parent as changed. */
    @Test fun directOpacityRecordsTheOwnerOnceAFrameAtMost() {
        val recordings = recordingsInDirectWrites { batch, frame -> batch.setOpacityDirect(2, 0.9f - frame / 40f) }
        assertTrue("$recordings recordings of the owner in 20 frames", recordings <= 20)
    }

    /** The very first recording belongs to the invisible box. Only its alpha changes afterwards. */
    private fun hiddenBox(view: BakeFramedView, opacity: Float = 0f) {
        view.applyFrame(10, 10, 90, 90)
        view.applyVisual(0xff202020.toInt(), 12f, 12f, 12f, 12f, 0f, 0, opacity, true, 0f)
    }

    private fun reveal(make: () -> View, alpha: Float = 1f) {
        lateinit var view: View
        main {
            view = make()
            owner.addView(view)
            hiddenBox(view as BakeFramedView)
        }
        assertEquals("initially hidden", Color.WHITE, picture().getPixel(50, 50))
        main { view.alpha = alpha }
        val kept = picture().getPixel(50, 50)
        main { view.invalidate() }
        val fresh = picture().getPixel(50, 50)
        assertTrue("a forced recording shows the box", fresh != Color.WHITE)
        assertEquals("alpha alone must show the same pixel as a fresh recording", fresh, kept)
    }

    @Test fun aBoxFirstRecordedAtZeroCanAppear() = reveal({ BakePaintGroup(activity) })
    @Test fun aClippedBoxFirstRecordedAtZeroCanAppearAtHalfOpacity() = reveal({ BakePaintGroup(activity) }, 0.5f)
    @Test fun aScrollFirstRecordedAtZeroCanAppear() = reveal({ BakeScroll(activity) })
    @Test fun aListFirstRecordedAtZeroCanAppear() = reveal({ BakeRecyclerList(activity) })
    @Test fun textFirstRecordedAtZeroCanAppear() = reveal({ BakeText(activity) })
    @Test fun anImageFirstRecordedAtZeroCanAppear() = reveal({ BakeImageView(activity) })

    @Test fun aTransitionCanRevealTheInitialRecording() {
        lateinit var box: BakeView
        main {
            box = BakePaintGroup(activity).also(owner::addView)
            hiddenBox(box, opacity = 1f)
            box.transitionAlpha = 0f
        }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        main { box.transitionAlpha = 1f }
        assertEquals(0xff202020.toInt(), picture().getPixel(50, 50))
    }

    @Test fun aParentRevealsTheLatestChildPaint() {
        lateinit var box: BakeView
        lateinit var child: BakeView
        main {
            box = BakePaintGroup(activity).also(owner::addView)
            hiddenBox(box)
            child = group(box, 0, 0, 80, 80, Color.RED, flat = false)
        }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        main { child.paint(Color.BLUE) }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        main { box.alpha = 1f }
        assertEquals("child changed while hidden", Color.BLUE, picture().getPixel(50, 50))
    }

    private fun opacityHost(): BakeViewHost {
        val target = host(owner)
        val batch = target.batchRegistry
        batch.commit {
            batch.createView(2, HostNodeKind.View, 0)
            batch.insertChild(1, 2, 0)
            hiddenBox(batch.lookup(2) as BakeView)
        }
        return target
    }

    @Test fun aDirectOpacityWriteCanRevealTheInitialRecording() {
        lateinit var target: BakeViewHost
        main { target = opacityHost() }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        main { target.setOpacityDirect(2, 1f) }
        assertEquals(0xff202020.toInt(), picture().getPixel(50, 50))
    }

    @Test fun anOpacityOnlyPaintCanFadeInFromZero() {
        lateinit var batch: AndroidBatchRegistry
        main { batch = opacityHost().batchRegistry }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        // The host side of a CSS opacity transition. No second background or layout command.
        for (opacity in listOf(0.5f, 1f)) {
            main { batch.commit { batch.applyPaint(2, DecodedPaint(propertiesOnly = true, opacity = opacity)) } }
            val kept = picture().getPixel(50, 50)
            if (opacity < 1f) assertTrue("halfway through the fade", Color.red(kept) in 33..254)
            else assertEquals(0xff202020.toInt(), kept)
        }
    }

    @Test fun aClippedFadeUsesOneRecordingForThirtyFrames() {
        var records = 0
        lateinit var box: BakeView
        main {
            box = object : BakeView(activity) {
                override fun draw(canvas: Canvas) {
                    if (canvas.isHardwareAccelerated) records++
                    super.draw(canvas)
                }
            }
            owner.addView(box)
            hiddenBox(box)
        }
        assertEquals(Color.WHITE, picture().getPixel(50, 50))
        assertEquals("initial hardware recording", 1, records)
        var last = Color.WHITE
        for (frame in 1..30) {
            main { box.alpha = frame / 30f }
            last = picture().getPixel(50, 50)
        }
        assertEquals("recordings including the initial one", 1, records)
        assertEquals("the last frame shows the fill", 0xff202020.toInt(), last)
    }
}
