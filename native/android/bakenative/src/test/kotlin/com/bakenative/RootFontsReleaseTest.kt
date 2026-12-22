package com.bakenative

import android.app.Activity
import android.graphics.Typeface
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import android.widget.FrameLayout
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.lang.ref.WeakReference
import kotlin.concurrent.thread

private const val TEXT = "Order total"

/** The names of the references that a garbage collection does not clear, within [attempts] tries. */
internal fun stillHeld(refs: Map<String, WeakReference<*>>, attempts: Int = 100): List<String> {
    repeat(attempts) {
        if (refs.values.all { it.get() == null }) return emptyList()
        System.gc()
        Thread.sleep(20)
    }
    return refs.filterValues { it.get() != null }.keys.toList()
}

/**
 * The fonts of a bundle go when its last root closes (#564). Weights other than 400 are left out: the
 * platform keeps every `Typeface.create(base, weight, italic)` in a cache of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RootFontsReleaseTest {
    private val sans = parityFontFile("Sans")
    private val arabic = parityFontFile("Arabic")
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = FrameLayout(activity).also { activity.setContentView(it) }
    private val main = shadowOf(activity.mainLooper)
    private val kept = ArrayList<Any>()

    @After
    fun tearDown() {
        kept.filterIsInstance<FontRoot>().forEach { it.close() }
        kept.clear()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    /** A root that uses its font everywhere a typeface is stored: texts, spans, a list's pool, the measurer. */
    private fun openRoot(): Pair<FontRoot, Map<String, WeakReference<Typeface>>> {
        val root = FontRoot(activity, window).load(fontBundle(BundleFace("Shared", arabic))).show(TEXT, "Shared")
        root.look(TEXT, "Shared")
        val rows = addScrolledList(root)
        main.idle()
        val pooled = rows.filter { it.parent != null && !it.isAttachedToWindow }
        assertTrue("The list has rows in its pool", pooled.isNotEmpty())
        val span = (root.mixed.styledText as Spanned)
            .getSpans(0, TEXT.length, MetricAffectingSpan::class.java).first()
        return root to mapOf(
            "text" to WeakReference(root.plain.paint.typeface),
            "mixed text" to WeakReference(TextPaint().also { span.updateMeasureState(it) }.typeface),
            "pooled row" to WeakReference(pooled.first().paint.typeface),
        )
    }

    private fun addScrolledList(root: FontRoot): List<BakeText> {
        val list = root.host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.page.addView(list)
        val rows = List(12) { index ->
            (root.host.createView(VIEW_KIND_TEXT) as BakeText).also {
                root.host.applyBatchText(it, DecodedTextRuns(runs = listOf(fontRun("Row $index", "Shared"))))
                pixels(it)
                list.registerSlotDeferred(index, it)
            }
        }
        list.queueListConfig(100, 50f, false)
        list.applyFrameDeferred(0, 0, 400, 300)
        list.flushPendingUpdates()
        list.queueScrollToIndex(1, 40, false)
        list.flushPendingUpdates()
        return rows
    }

    /** Closes the root in a frame of its own, so no local of the test keeps it. */
    private fun openAndClose(keepRoot: Boolean = false, beforeClose: () -> Unit = {}): Map<String, WeakReference<Typeface>> {
        val (root, faces) = openRoot()
        beforeClose()
        root.close()
        NativeCalls.take()
        if (keepRoot) kept.add(root)
        return faces
    }

    @Test
    fun theCheckSeesAHeldTypeface() {
        val face = Typeface.createFromFile(sans)
        kept.add(face)
        assertEquals(listOf("held"), stillHeld(mapOf("held" to WeakReference(face)), attempts = 5))
    }

    @Test
    fun theFacesGoWithTheLastRootAndOtherBundlesStay() {
        val first = FontRoot(activity, window).load(fontBundle(BundleFace("Shared", sans))).show(TEXT, "Shared")
        kept.add(first)
        val expected = first.look(TEXT, "Shared")
        val faces = openAndClose()
        main.idle()
        assertEquals(emptyList<String>(), stillHeld(faces))
        assertEquals(expected, first.look(TEXT, "Shared"))
    }

    @Test
    fun aClosedRootThatTheAppKeepsHoldsNoFaces() {
        val faces = openAndClose(keepRoot = true)
        main.idle()
        assertEquals(emptyList<String>(), stillHeld(faces))
    }

    @Test
    fun aRootClosedRightAfterAFontRegistrationIsReleasedAndNotCalled() {
        val faces = openAndClose { thread { BakeNativeRootView.registerFont("Late Closed", arabic) }.join() }
        main.idle()
        assertEquals("calls into a destroyed document", emptyList<String>(), NativeCalls.take())
        assertEquals(emptyList<String>(), stillHeld(faces))
    }
}
