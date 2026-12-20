package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeHostLogicTest {
    @Test
    fun inlineBadgeAndParentKeepTheirDistinctWidthsAt420Dpi() {
        val density = 420f / 160f
        val badge = computeFrameBoundsPx(24f, 0f, 60f, 22f, density)
        val parent = computeFrameBoundsPx(24f, 0f, 280f, 22f, density)
        assertEquals(158, badge.right - badge.left)
        assertEquals(735, parent.right - parent.left)
    }

    @Test
    fun computeFrameBoundsPxRoundsAndEnforcesMinimumOnePxForPositiveSizes() {
        val normal = computeFrameBoundsPx(10f, 20f, 100f, 50f, 2.5f)
        assertEquals(FrameBoundsPx(25, 50, 275, 175), normal)

        // Tiny positive dimensions must clamp to at least 1px wide/tall.
        val hairline = computeFrameBoundsPx(10f, 20f, 0.1f, 0.05f, 2f)
        assertEquals(FrameBoundsPx(20, 40, 21, 41), hairline)

        // Zero dimensions stay zero-sized.
        val zero = computeFrameBoundsPx(10f, 20f, 0f, 0f, 3f)
        assertEquals(FrameBoundsPx(30, 60, 30, 60), zero)
    }

    @Test
    fun computeVisualZLevelAndFallbackTranslationZ() {
        // Positioned flag lifts non-negative zIndex by ceil(stickyMinZPx).
        assertEquals(4, computeVisualZLevel(BORDER_STYLE_POSITIONED_FLAG, 0, 3.2f))
        assertEquals(9, computeVisualZLevel(BORDER_STYLE_POSITIONED_FLAG, 5, 3.2f))
        // Negative zIndex stays negative even with positioned flag.
        assertEquals(-1, computeVisualZLevel(BORDER_STYLE_POSITIONED_FLAG, -1, 4f))
        // Unpositioned keeps zIndex unchanged.
        assertEquals(2, computeVisualZLevel(0, 2, 10f))

        // Fallback translationZ promotes level=0 views when sticky is active.
        assertEquals(2.5f, computeFallbackTranslationZ(0, hasActiveSticky = true, stickyMinZPx = 2.5f), 0f)
        assertEquals(0f, computeFallbackTranslationZ(0, hasActiveSticky = false, stickyMinZPx = 2.5f), 0f)
        assertEquals(7f, computeFallbackTranslationZ(7, hasActiveSticky = true, stickyMinZPx = 2.5f), 0f)
    }

    @Test
    fun parseStorageKeyRoutesKvSecurePrefsAndInvalid() {
        assertEquals(StorageKeyRoute.Kv("default", "token"), parseStorageKey("kv:default/token"))
        assertEquals(StorageKeyRoute.Kv("store1", "a/b/c"), parseStorageKey("kv:store1/a/b/c"))
        assertEquals(StorageKeyRoute.Invalid, parseStorageKey("kv:"))
        assertEquals(StorageKeyRoute.Invalid, parseStorageKey("kv:/key"))
        assertEquals(StorageKeyRoute.Invalid, parseStorageKey("kv:store/"))
        assertEquals(StorageKeyRoute.Invalid, parseStorageKey("kv:noslash"))

        assertEquals(StorageKeyRoute.Secure("auth_token"), parseStorageKey("secure:auth_token"))
        assertEquals(StorageKeyRoute.Invalid, parseStorageKey("secure:"))

        assertEquals(StorageKeyRoute.Prefs("theme"), parseStorageKey("theme"))
        assertEquals(StorageKeyRoute.Prefs(""), parseStorageKey(""))
    }

    @Test
    fun encodeAndDecodeStorageDiskValuesRoundTrip() {
        assertEquals("null", encodeStorageDiskValue(null))
        assertEquals("true", encodeStorageDiskValue(true))
        assertEquals("false", encodeStorageDiskValue(false))
        assertEquals("42", encodeStorageDiskValue(42.0))
        assertEquals("3.5", encodeStorageDiskValue(3.5))
        assertEquals("7", encodeStorageDiskValue(7.0f))
        assertEquals("1.25", encodeStorageDiskValue(1.25f))
        assertEquals("99", encodeStorageDiskValue(99))
        assertEquals("\"hello\"", encodeStorageDiskValue("hello"))

        val nested = mapOf("a" to 1, "b" to listOf(true, null, "x"), "c" to mapOf("k" to "v"))
        val encodedNested = encodeStorageDiskValue(nested)
        val decodedNested = decodeStorageDiskValue(encodedNested) as Map<*, *>
        assertEquals(1.0, decodedNested["a"])
        assertEquals(listOf(true, null, "x"), decodedNested["b"])
        assertEquals(mapOf("k" to "v"), decodedNested["c"])

        assertNull(decodeStorageDiskValue(""))
        assertNull(decodeStorageDiskValue("   "))
        assertNull(decodeStorageDiskValue("null"))
        assertNull(decodeStorageDiskValue("undefined"))
        assertEquals(true, decodeStorageDiskValue("true"))
        assertEquals(false, decodeStorageDiskValue("false"))
        assertEquals(123.5, decodeStorageDiskValue("123.5"))
        assertEquals("hello", decodeStorageDiskValue("\"hello\""))
        // Unquoted plain text that isn't JSON falls back cleanly.
        assertEquals("raw-unquoted", decodeStorageDiskValue("raw-unquoted"))
    }

    @Test
    fun toStorageJsonAndFromStorageJsonHandleNullsAndNestedContainers() {
        assertEquals(JSONObject.NULL, toStorageJson(null))
        val obj = toStorageJson(mapOf("k" to listOf(1, null, "s"))) as JSONObject
        assertTrue(obj.getJSONArray("k") is JSONArray)
        assertNull(fromStorageJson(JSONObject.NULL))
        assertEquals(5.0, fromStorageJson(5))
    }

    @Test
    fun formatStorageScalarFormatsIntegersFloatsBooleansAndRejectsCollections() {
        assertEquals("abc", formatStorageScalar("abc"))
        assertEquals("true", formatStorageScalar(true))
        assertEquals("42", formatStorageScalar(42.0))
        assertEquals("42.5", formatStorageScalar(42.5))
        assertEquals("9", formatStorageScalar(9.0f))
        assertEquals("9.25", formatStorageScalar(9.25f))
        assertEquals("NaN", formatStorageScalar(Double.NaN))
        assertEquals("17", formatStorageScalar(17L))
        assertNull(formatStorageScalar(listOf(1, 2)))
        assertNull(formatStorageScalar(mapOf("a" to 1)))
        assertNull(formatStorageScalar(null))
    }

    @Test
    fun chunkAndScreenGroupAndListBindHelpers() {
        assertTrue(isValidChunkId("chunks/home.hbc"))
        assertFalse(isValidChunkId(""))
        assertFalse(isValidChunkId("/etc/passwd"))
        assertFalse(isValidChunkId("chunks/../secret.hbc"))
        assertFalse(isValidChunkId("chunks\\evil.hbc"))

        assertEquals("chunks/home.js", chunkFallbackJsId("chunks/home.hbc"))
        assertNull(chunkFallbackJsId("chunks/home.js"))

        assertEquals("tabs", normalizeScreenGroup("  tabs  "))
        assertNull(normalizeScreenGroup("   "))
        assertNull(normalizeScreenGroup(null))

        assertEquals(3.0 * 16777216.0 + 42.0, packListBindPayload(3, 42), 0.0)
    }

    @Test
    fun pointerAndWheelEventPayloadsAndHandlerMaskHelpers() {
        val ptr = buildPointerEventPayload(
            pointerId = 2,
            clientXDp = 50f,
            clientYDp = 80f,
            scrollXPx = 20,
            scrollYPx = 40,
            density = 2f,
            buttons = 1,
            pointerType = "touch",
            eventTimeMs = 1234L,
        )
        assertEquals(2.0, ptr["pointerId"])
        assertEquals(50.0, ptr["clientX"])
        assertEquals(80.0, ptr["clientY"])
        assertEquals(60.0, ptr["pageX"])
        assertEquals(100.0, ptr["pageY"])
        assertEquals(1.0, ptr["buttons"])
        assertEquals("touch", ptr["pointerType"])
        assertEquals(1234.0, ptr["timeStamp"])

        val wheel = buildWheelEventPayload(
            xPx = 100f,
            yPx = 200f,
            axisHScroll = 0f,
            axisVScroll = -1f,
            scrollFactorX = 64f,
            scrollFactorY = 64f,
            scrollXPx = 0,
            scrollYPx = 50,
            density = 2f,
            eventTimeMs = 5678L,
        )
        // Negative AXIS_VSCROLL in Android is positive deltaY (scroll down) in DOM.
        assertEquals(0.0, wheel["deltaX"])
        assertEquals(32.0, wheel["deltaY"])
        assertEquals(0.0, wheel["deltaZ"])
        assertEquals(0.0, wheel["deltaMode"])
        assertEquals(50.0, wheel["clientX"])
        assertEquals(100.0, wheel["clientY"])
        assertEquals(50.0, wheel["pageX"])
        assertEquals(125.0, wheel["pageY"])
        assertEquals(true, wheel["cancelable"])
        assertEquals(5678.0, wheel["timeStamp"])

        // Zero vertical scroll must not produce -0.0.
        val zeroWheel = buildWheelEventPayload(0f, 0f, 0f, 0f, 64f, 64f, 0, 0, 1f, 0L)
        assertEquals(0L, java.lang.Double.doubleToRawLongBits(zeroWheel["deltaY"] as Double))

        assertTrue(wantsPointerHandler(HANDLER_POINTER))
        assertFalse(wantsPointerHandler(HANDLER_PRESS))
        assertTrue(wantsWheelHandler(HANDLER_WHEEL))
        assertTrue(blocksScrollHandler(HANDLER_TOUCH_ACTION_NONE))
        assertTrue(wantsTouchListener(HANDLER_POINTER))
        assertTrue(wantsTouchListener(HANDLER_TOUCH_ACTION_NONE))
        assertFalse(wantsTouchListener(HANDLER_PRESS))
        assertTrue(touchListenerConsumesEvent(HANDLER_POINTER))
        assertFalse(touchListenerConsumesEvent(HANDLER_POINTER or HANDLER_PRESS))
        assertFalse(touchListenerConsumesEvent(HANDLER_TOUCH_ACTION_NONE))
        assertTrue(isPreventDefaultFlagged(2))
        assertTrue(isPreventDefaultFlagged(3))
        assertFalse(isPreventDefaultFlagged(1))
    }
}
