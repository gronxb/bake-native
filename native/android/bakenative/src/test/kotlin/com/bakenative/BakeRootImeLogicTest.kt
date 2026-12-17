package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootImeLogicTest {
    @Test
    fun imeInsetsGateSuppressesChangesWhileAnimating() {
        val gate = ImeInsetsGate()
        assertTrue(gate.reportsChange(0, 700))
        assertFalse(gate.reportsChange(700, 700))

        gate.prepare()
        assertFalse(gate.reportsChange(0, 700))
        gate.end()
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
    fun imeKeyboardAvoidanceSplitsShiftBetweenScrollAndClampedPan() {
        assertEquals(0 to 0f, computeImeKeyboardAvoidance(800, 0, 0, 770f, 50, 12f))
        assertEquals(0 to 0f, computeImeKeyboardAvoidance(0, 0, 300, 770f, 50, 12f))
        assertEquals(0 to 0f, computeImeKeyboardAvoidance(800, 0, 300, 400f, 0, 12f))

        val (scrollOnly, panZero) = computeImeKeyboardAvoidance(800, 0, 300, 600f, 200, 12f)
        assertEquals(112, scrollOnly)
        assertEquals(0f, panZero, 0.001f)

        val (scrollPartial, panPartial) = computeImeKeyboardAvoidance(800, 0, 300, 770f, 100, 12f)
        assertEquals(100, scrollPartial)
        assertEquals(-182f, panPartial, 0.001f)

        // Pan is capped at -imeOverlapPx even if field extends past root bottom.
        val (scrollNone, panCapped) = computeImeKeyboardAvoidance(800, 0, 200, 950f, 0, 12f)
        assertEquals(0, scrollNone)
        assertEquals(-200f, panCapped, 0.001f)
    }

    @Test
    fun avoidanceModeHeightAndAnimationProgressHelpers() {
        assertEquals("manual", normalizeKeyboardAvoidanceMode("MANUAL"))
        assertEquals("manual", normalizeKeyboardAvoidanceMode("manual"))
        assertEquals("auto", normalizeKeyboardAvoidanceMode("auto"))
        assertEquals("auto", normalizeKeyboardAvoidanceMode("other"))
        assertEquals("auto", normalizeKeyboardAvoidanceMode(null))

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
