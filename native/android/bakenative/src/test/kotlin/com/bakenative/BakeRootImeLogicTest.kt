package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootImeLogicTest {
    @Test
    fun openingKeyboardRetargetedBeforeLayoutProducesOnePair() {
        val gate = ImeInsetsGate()
        val opening = Any()
        val numeric = Any()
        gate.prepare(opening)
        assertTrue(gate.start(opening, 883))
        // Android ends the first animation before preparing its replacement.
        assertTrue(gate.awaitFinalLayout(opening))
        assertFalse(gate.acceptsProgress(opening))
        assertFalse(gate.reportsChange(883, 767))
        gate.prepare(numeric)
        assertFalse(gate.end(opening, 883))
        assertFalse(gate.start(numeric, 767))
        assertTrue(gate.acceptsProgress(numeric))
        assertTrue(gate.awaitFinalLayout(numeric))
        assertTrue(gate.end(numeric, 767))
        assertFalse(gate.reportsChange(883, 767))

        // A later, independent resize to the text keyboard still has its own pair.
        gate.prepare(opening)
        assertTrue(gate.start(opening, 883))
        assertTrue(gate.end(opening, 883))
    }

    @Test
    fun lastInsetsBeforeDrawSettleOnceAndSameHeightFocusChangeIsSilent() {
        val gate = ImeInsetsGate()
        val opening = Any()
        gate.prepare(opening)
        assertTrue(gate.start(opening, 883))
        assertTrue(gate.awaitFinalLayout(opening))
        assertFalse(gate.awaitFinalLayout(opening))
        assertFalse(gate.reportsChange(883, 767))
        assertTrue(gate.end(opening, 767))
        assertFalse(gate.reportsChange(883, 767))

        val fieldSwitch = Any()
        gate.prepare(fieldSwitch)
        assertFalse(gate.start(fieldSwitch, 767))
        assertFalse(gate.acceptsProgress(fieldSwitch))
        assertFalse(gate.awaitFinalLayout(fieldSwitch))
        assertFalse(gate.isAnimating)
        assertTrue(gate.reportsChange(767, 0))
    }

    @Test
    fun replacementAnimationAndLateInsetsProduceOnePairPerResize() {
        val gate = ImeInsetsGate()
        val first = Any()
        val replacement = Any()
        gate.prepare(first)
        assertTrue(gate.start(first, 600))
        assertTrue(gate.acceptsProgress(first))
        gate.prepare(replacement)
        assertFalse(gate.acceptsProgress(first))
        assertFalse(gate.end(first, 300))
        assertFalse(gate.start(replacement, 600))
        assertTrue(gate.acceptsProgress(replacement))
        assertTrue(gate.end(replacement, 600))
        assertFalse(gate.reportsChange(0, 600))
        gate.prepare(first)
        assertFalse(gate.start(first, 600))
        assertFalse(gate.acceptsProgress(first))
        assertFalse(gate.end(first, 600))
        gate.prepare(replacement)
        assertTrue(gate.start(replacement, 720))
        assertTrue(gate.end(replacement, 720))
        assertTrue(gate.reportsChange(720, 0))
    }

    @Test
    fun cancelledPreparationDoesNotSettleAnIntermediateKeyboardHeight() {
        val gate = ImeInsetsGate()
        val cancelled = Any()
        val actual = Any()
        gate.prepare(cancelled)
        assertFalse(gate.end(cancelled, 640))
        assertFalse(gate.isAnimating)
        gate.prepare(actual)
        assertTrue(gate.start(actual, 640))
        assertTrue(gate.end(actual, 640))
        assertFalse(gate.reportsChange(0, 640))
        assertTrue(gate.reportsChange(640, 720))
    }

    /** A keyboard of 600 that the page knows, and an animation that starts at that height, so it is refused. */
    private fun endsWithoutAStart(gate: ImeInsetsGate): Any {
        assertTrue(gate.end(currentPx = 600))
        val quiet = Any()
        gate.prepare(quiet)
        assertFalse(gate.start(quiet, 600))
        assertFalse(gate.awaitFinalLayout(quiet))
        return quiet
    }

    @Test
    fun aHeightThatAnUnstartedAnimationLeftIsToldOnce() {
        val gate = ImeInsetsGate()
        val quiet = endsWithoutAStart(gate)
        assertTrue(gate.awaitUnheardLayout(quiet, 0))
        assertFalse("another animation has nothing to do with it", gate.awaitUnheardLayout(Any(), 0))
        assertEquals(true, gate.settleUnheard(quiet, 0))
        assertEquals("told", null, gate.settleUnheard(quiet, 0))
        assertFalse(gate.awaitUnheardLayout(quiet, 0))
        assertFalse(gate.reportsChange(600, 0))
    }

    @Test
    fun theHeightThatThePageKnowsIsNotToldAgain() {
        val gate = ImeInsetsGate()
        val quiet = endsWithoutAStart(gate)
        assertFalse(gate.awaitUnheardLayout(quiet, 600))
        // The other window has not heard yet: the look finds the old height, and the insets that follow are a change.
        assertEquals(false, gate.settleUnheard(quiet, 600))
        assertTrue(gate.reportsChange(600, 0))
    }

    @Test
    fun aNewerAnimationOrReportTakesTheLookAway() {
        val gate = ImeInsetsGate()
        val quiet = endsWithoutAStart(gate)
        val next = Any()
        gate.prepare(next)
        assertEquals(null, gate.settleUnheard(quiet, 0))
        assertTrue("the newer one still reports", gate.start(next, 0))
        assertTrue(gate.end(next, 0))

        val reported = ImeInsetsGate()
        val first = endsWithoutAStart(reported)
        assertTrue(reported.end(currentPx = 0))
        assertEquals(null, reported.settleUnheard(first, 0))
    }

    @Test
    fun imeInsetsGateSuppressesChangesWhileAnimating() {
        val gate = ImeInsetsGate()
        assertFalse(gate.isAnimating)
        assertTrue(gate.reportsChange(0, 700))
        assertFalse(gate.reportsChange(700, 700))

        gate.prepare()
        assertTrue(gate.isAnimating)
        assertFalse(gate.reportsChange(0, 700))
        gate.end()
        assertFalse(gate.isAnimating)
        assertTrue(gate.reportsChange(700, 0))
    }

    @Test
    fun escapeDismissesSoftKeyboardOnlyOnUncanceledEscapeKeyUpWithFocusedEditTextAndVisibleIme() {
        assertTrue(shouldDismissSoftKeyboardOnEscape(KEYCODE_ESCAPE_PURE, KEY_ACTION_UP_PURE, false, true, true))
        assertFalse(shouldDismissSoftKeyboardOnEscape(KEYCODE_ESCAPE_PURE, 0, false, true, true))
        assertFalse(shouldDismissSoftKeyboardOnEscape(KEYCODE_ESCAPE_PURE, KEY_ACTION_UP_PURE, true, true, true))
        assertFalse(shouldDismissSoftKeyboardOnEscape(KEYCODE_ESCAPE_PURE, KEY_ACTION_UP_PURE, false, false, true))
        assertFalse(shouldDismissSoftKeyboardOnEscape(KEYCODE_ESCAPE_PURE, KEY_ACTION_UP_PURE, false, true, false))
        assertFalse(shouldDismissSoftKeyboardOnEscape(66, KEY_ACTION_UP_PURE, false, true, true))
    }

    @Test
    fun softKeyboardVisibleForBackUsesLiveInsetsAuthoritativelyOnApi30Plus() {
        // Stale cached imeBottomInsetPx must NOT override explicit closed live WindowInsets.
        assertFalse(
            isSoftKeyboardVisibleForBack(
                sdkInt = 34,
                imeBottomInsetPx = 700,
                imeAnimating = false,
                hasLiveWindowInsets = true,
                rootWindowImeInsetPx = 0,
                rootWindowImeVisible = false,
                modalWindowImeInsetPx = 0,
                modalWindowImeVisible = false,
                sheetWindowImeInsetPx = 0,
                sheetWindowImeVisible = false,
            ),
        )
        // Cached inset is respected while an IME animation is running or live insets are unavailable.
        assertTrue(
            isSoftKeyboardVisibleForBack(
                sdkInt = 34,
                imeBottomInsetPx = 700,
                imeAnimating = true,
                hasLiveWindowInsets = true,
                rootWindowImeInsetPx = 0,
                rootWindowImeVisible = false,
                modalWindowImeInsetPx = 0,
                modalWindowImeVisible = false,
                sheetWindowImeInsetPx = 0,
                sheetWindowImeVisible = false,
            ),
        )
        assertTrue(
            isSoftKeyboardVisibleForBack(
                sdkInt = 34,
                imeBottomInsetPx = 700,
                imeAnimating = false,
                hasLiveWindowInsets = false,
                rootWindowImeInsetPx = 0,
                rootWindowImeVisible = false,
                modalWindowImeInsetPx = 0,
                modalWindowImeVisible = false,
                sheetWindowImeInsetPx = 0,
                sheetWindowImeVisible = false,
            ),
        )
        // Live WindowInsets across main, modal, sheet (bottom > 0 or floating visible) return true.
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 640, false, 0, false, 0, false))
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 0, true, 0, false, 0, false))
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 0, false, 720, false, 0, false))
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 0, false, 0, true, 0, false))
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 0, false, 0, false, 500, false))
        assertTrue(isSoftKeyboardVisibleForBack(34, 0, false, true, 0, false, 0, false, 0, true))

        // Below API 30 the caller passes what the window says now.
        assertTrue(isSoftKeyboardVisibleForBack(29, 600, false, false, 0, false, 0, false, 0, false))
        assertFalse(isSoftKeyboardVisibleForBack(29, 0, false, false, 0, false, 0, false, 0, false))
    }

    @Test
    fun selectBackImeTargetWindowPrefersLiveImeOwnerThenActiveDialogFallback() {
        // Modal window live IME -> MODAL.
        assertEquals(
            BackImeTargetWindow.MODAL,
            selectBackImeTargetWindow(
                hasActiveModal = true,
                hasActiveSheet = false,
                rootWindowImeInsetPx = 0,
                rootWindowImeVisible = false,
                modalWindowImeInsetPx = 720,
                modalWindowImeVisible = true,
                sheetWindowImeInsetPx = 0,
                sheetWindowImeVisible = false,
            ),
        )
        // Root live IME even while a modal dialog with non-input focus is open -> ROOT.
        assertEquals(
            BackImeTargetWindow.ROOT,
            selectBackImeTargetWindow(
                hasActiveModal = true,
                hasActiveSheet = false,
                rootWindowImeInsetPx = 680,
                rootWindowImeVisible = true,
                modalWindowImeInsetPx = 0,
                modalWindowImeVisible = false,
                sheetWindowImeInsetPx = 0,
                sheetWindowImeVisible = false,
            ),
        )
        // Sheet window live IME -> SHEET.
        assertEquals(
            BackImeTargetWindow.SHEET,
            selectBackImeTargetWindow(
                hasActiveModal = false,
                hasActiveSheet = true,
                rootWindowImeInsetPx = 0,
                rootWindowImeVisible = false,
                modalWindowImeInsetPx = 0,
                modalWindowImeVisible = false,
                sheetWindowImeInsetPx = 560,
                sheetWindowImeVisible = true,
            ),
        )
        // API < 30 / null live insets fallback prefers active modal, then sheet, then root.
        assertEquals(
            BackImeTargetWindow.MODAL,
            selectBackImeTargetWindow(true, false, 0, false, 0, false, 0, false),
        )
        assertEquals(
            BackImeTargetWindow.SHEET,
            selectBackImeTargetWindow(false, true, 0, false, 0, false, 0, false),
        )
        assertEquals(
            BackImeTargetWindow.ROOT,
            selectBackImeTargetWindow(false, false, 0, false, 0, false, 0, false),
        )
    }

    @Test
    fun heightAndAnimationProgressHelpers() {
        assertEquals(156.25, computeKeyboardHeightDpRounded(3125, 20f), 0.0001)
        assertEquals(0.0, computeKeyboardHeightDpRounded(300, 0f), 0.0001)

        assertEquals(0.25f, computeImeAnimationProgress(0.25f, showing = true), 0.001f)
        assertEquals(0.75f, computeImeAnimationProgress(0.25f, showing = false), 0.001f)
        assertEquals(1f, computeImeAnimationProgress(1.5f, showing = true), 0.001f)
        assertEquals(0f, computeImeAnimationProgress(1.5f, showing = false), 0.001f)
    }

    @Test
    fun keyboardEventPayloadAndDeduplicator() {
        val show = buildKeyboardEventPayload(
            state = "didShow",
            overlapPx = 600,
            targetOverlapPx = 600,
            imeBottomInsetPx = 600,
            windowSafeBottomPx = 48,
            ignoresSafeArea = true,
            density = 2f,
            progress = null,
            durationMs = 0L,
        )
        assertEquals("didShow", show["state"])
        assertEquals(300.0, show["height"])
        assertEquals(300.0, show["targetHeight"])
        assertEquals(24.0, show["bottomInset"])
        assertEquals(1.0, show["progress"])
        assertEquals(true, show["visible"])

        val willShow = buildKeyboardEventPayload(
            state = "willShow",
            overlapPx = 0,
            targetOverlapPx = 600,
            imeBottomInsetPx = 0,
            windowSafeBottomPx = 48,
            ignoresSafeArea = false,
            density = 2f,
            progress = 0f,
            durationMs = 250L,
        )
        assertEquals(0.0, willShow["bottomInset"])
        assertEquals(250.0, willShow["duration"])
        assertEquals(true, willShow["visible"])

        val hide = buildKeyboardEventPayload(
            state = "didHide",
            overlapPx = 0,
            targetOverlapPx = 0,
            imeBottomInsetPx = 0,
            windowSafeBottomPx = 48,
            ignoresSafeArea = false,
            density = 2f,
        )
        assertEquals(0.0, hide["progress"])
        assertEquals(false, hide["visible"])

        val dedup = KeyboardEventDeduplicator()
        val move1 = buildKeyboardEventPayload("move", 200, 600, 200, 0, false, 2f, 0.3333f, 250L)
        assertTrue(dedup.shouldEmit("move", move1))
        assertFalse(dedup.shouldEmit("move", HashMap(move1)))
        // Non-move states always emit even if identical payload is repeated.
        assertTrue(dedup.shouldEmit("didShow", show))
        assertTrue(dedup.shouldEmit("didShow", HashMap(show)))
        dedup.reset()
        assertTrue(dedup.shouldEmit("move", move1))
    }
}
