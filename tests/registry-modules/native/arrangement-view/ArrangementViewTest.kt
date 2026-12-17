package bakenative.app.arrangement

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ArrangementViewTest {
    private fun opts(
        overlay: Boolean = false,
        axes: String = "both",
        edge: String = "leading",
        policy: String = "avoidSeparating",
        gap: Int = 24,
        minSplit: Int = 600,
        rtl: Boolean = false,
    ) = ArrangementOptions(overlay, axes, edge, policy, gap, minSplit, rtl)

    @Test fun boxClipAndFoldInsideBoundaryConditions() {
        val area = Box(100, 50, 900, 650)
        assertEquals(Box(100, 50, 200, 150), area.clip(Box(0, 0, 200, 150)))
        assertNull(area.clip(Box(900, 50, 1000, 200))) // touching edge -> empty

        // Zero-width vertical crease strictly inside horizontal bounds is retained and clipped vertically.
        val crease = FoldBox(Box(500, 0, 500, 800), vertical = true, separating = true, flat = false)
        val inside = crease.inside(area)
        assertNotNull(inside)
        assertEquals(Box(500, 50, 500, 650), inside!!.box)

        // Vertical fold touching left/right edge has no content on both sides -> ignored.
        assertNull(FoldBox(Box(100, 0, 100, 800), vertical = true, separating = true, flat = true).inside(area))
        assertNull(FoldBox(Box(900, 0, 900, 800), vertical = true, separating = true, flat = true).inside(area))

        // Horizontal fold strictly inside vertical bounds is clipped horizontally.
        val hFold = FoldBox(Box(0, 350, 1200, 360), vertical = false, separating = true, flat = false)
        assertEquals(Box(100, 350, 900, 360), hFold.inside(area)!!.box)
        // Horizontal fold outside area vertically -> ignored.
        assertNull(FoldBox(Box(0, 650, 1200, 660), vertical = false, separating = true, flat = false).inside(area))
    }

    @Test fun flatSplitCompactThresholdOverlayAndRtlEdges() {
        val compact = Box(0, 0, 599, 400)
        val single = arrange(compact, emptyList(), opts())
        assertEquals(compact, single.primary)
        assertNull(single.secondary)
        assertFalse(single.hingeSplit)

        val wide = Box(0, 0, 800, 500)
        val overlay = arrange(wide, emptyList(), opts(overlay = true))
        assertEquals(wide, overlay.primary)
        assertEquals(wide, overlay.secondary)
        assertFalse(overlay.hingeSplit)

        // LTR leading: primary left, secondary right.
        val ltr = arrange(wide, emptyList(), opts())
        assertEquals(Box(0, 0, 400, 500), ltr.primary)
        assertEquals(Box(400, 0, 800, 500), ltr.secondary)

        // RTL leading: primary right, secondary left.
        val rtlLeading = arrange(wide, emptyList(), opts(rtl = true))
        assertEquals(Box(400, 0, 800, 500), rtlLeading.primary)
        assertEquals(Box(0, 0, 400, 500), rtlLeading.secondary)

        // RTL trailing: primary left, secondary right.
        val rtlTrailing = arrange(wide, emptyList(), opts(edge = "trailing", rtl = true))
        assertEquals(Box(0, 0, 400, 500), rtlTrailing.primary)
        assertEquals(Box(400, 0, 800, 500), rtlTrailing.secondary)

        // Vertical axis with bottom primary edge.
        val tall = Box(0, 0, 400, 800)
        val bottomPrimary = arrange(tall, emptyList(), opts(edge = "bottom"))
        assertEquals(Box(0, 400, 400, 800), bottomPrimary.primary)
        assertEquals(Box(0, 0, 400, 400), bottomPrimary.secondary)
    }

    @Test fun foldAvoidancePoliciesAndHingeGapExpansion() {
        val area = Box(0, 0, 800, 600)
        val nonSeparatingCrease = FoldBox(Box(400, 0, 400, 600), vertical = true, separating = false, flat = true)
        val separatingCrease = FoldBox(Box(400, 0, 400, 600), vertical = true, separating = true, flat = false)

        // avoidSeparating ignores a non-separating crease, so overlay stays overlapping.
        val flatOverlay = arrange(area, listOf(nonSeparatingCrease), opts(overlay = true, policy = "avoidSeparating"))
        assertFalse(flatOverlay.hingeSplit)
        assertEquals(area, flatOverlay.primary)
        assertEquals(area, flatOverlay.secondary)

        // alwaysAvoid splits even around a non-separating crease and expands zero-width crease by hingeGap=24.
        val always = arrange(area, listOf(nonSeparatingCrease), opts(overlay = true, policy = "alwaysAvoid", gap = 24))
        assertTrue(always.hingeSplit)
        assertEquals(Box(0, 0, 388, 600), always.primary)
        assertEquals(Box(412, 0, 800, 600), always.secondary)

        // neverAvoid ignores even a separating fold.
        val never = arrange(area, listOf(separatingCrease), opts(overlay = true, policy = "neverAvoid"))
        assertFalse(never.hingeSplit)

        // Horizontal fold splits vertically when axes allows vertical.
        val hFold = FoldBox(Box(0, 300, 800, 320), vertical = false, separating = true, flat = false)
        val tabletop = arrange(area, listOf(hFold), opts(axes = "both", gap = 24))
        assertTrue(tabletop.hingeSplit)
        assertEquals(Box(0, 0, 800, 298), tabletop.primary)
        assertEquals(Box(0, 322, 800, 600), tabletop.secondary)

        // Horizontal-only axes ignores horizontal folds.
        val ignoredAxis = arrange(area, listOf(hFold), opts(axes = "horizontal", overlay = true))
        assertFalse(ignoredAxis.hingeSplit)
    }

    @Test fun tinyOrZeroContainersStayInBoundsWithoutOverlappingSplit() {
        val zero = Box(0, 0, 0, 0)
        val zSplit = arrange(zero, emptyList(), opts(minSplit = 0))
        assertEquals(zero, zSplit.primary)
        assertNull(zSplit.secondary)
        assertFalse(zSplit.hingeSplit)

        val onePx = Box(10, 20, 11, 120)
        val oSplit = arrange(onePx, emptyList(), opts(axes = "horizontal", minSplit = 0))
        assertEquals(onePx, oSplit.primary)
        assertNull(oSplit.secondary)
        assertFalse(oSplit.hingeSplit)

        val oOverlay = arrange(onePx, emptyList(), opts(overlay = true, axes = "horizontal", minSplit = 0))
        assertEquals(onePx, oOverlay.primary)
        assertEquals(onePx, oOverlay.secondary)
        assertFalse(oOverlay.hingeSplit)
    }

    @Test fun viewRejectsMalformedPayloadsAndHandlesNullFieldsSafely() {
        val view = ArrangementView(RuntimeEnvironment.getApplication())
        // Malformed JSON must fail closed without throwing JSONException.
        view.applyCustomPayload("not-json{")
        view.applyCustomPayload("")
        // Explicit JSON null fields and negative/NaN hingeGap must not crash.
        view.applyCustomPayload(
            """{"arrangement":null,"axes":null,"primaryEdge":null,"hingePolicy":null,"hingeGap":-10,"mounted":true}""",
        )
    }
}
