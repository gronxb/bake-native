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

    @Test
    fun computeRootWindowOriginDpCountsStatusBarOnceAcrossWindowModes() {
        // Edge-to-edge full-screen root behind status bar: page starts at decorView origin (0, 0).
        val edgeToEdge = computeRootWindowOriginDp(0, 0, 0, 0, 2.5f)
        assertEquals(0f, edgeToEdge[0], 0.001f)
        assertEquals(0f, edgeToEdge[1], 0.001f)

        // Non-edge-to-edge Brownfield root below 24dp status bar (60px) + 56dp toolbar (140px) at 2.5x:
        // decorView is at screen (0, 0), pageScrollView is at screen (0, 200) -> 80dp (status bar counted once).
        val nonEdge = computeRootWindowOriginDp(0, 200, 0, 0, 2.5f)
        assertEquals(0f, nonEdge[0], 0.001f)
        assertEquals(80f, nonEdge[1], 0.001f)

        // Offset Brownfield card smaller than the OS window (24dp left margin = 60px, 186dp top = 465px):
        val offsetCard = computeRootWindowOriginDp(60, 465, 0, 0, 2.5f)
        assertEquals(24f, offsetCard[0], 0.001f)
        assertEquals(186f, offsetCard[1], 0.001f)

        // Split-screen bottom Activity starting at screen y=1000px with 56dp (140px) toolbar above root:
        val splitScreen = computeRootWindowOriginDp(20, 1140, 0, 1000, 2.5f)
        assertEquals(8f, splitScreen[0], 0.001f)
        assertEquals(56f, splitScreen[1], 0.001f)
    }

    @Test
    fun resolveRootWindowOriginDpStaysStableDuringModalAnimationAndOffsetCardLayout() {
        // Split-screen Activity decorView at screen (0, 1000) hosting an offset card at window (24dp, 186dp)
        // -> pageScrollView screen position = (60, 1465) at 2.5x density.
        val stableDecor = WindowOriginCandidate(
            attached = true,
            laidOut = true,
            width = 975,
            height = 1110,
            screenX = 0,
            screenY = 1000,
        )
        val fallbackRoot = WindowOriginCandidate(
            attached = true,
            laidOut = true,
            width = 800,
            height = 650,
            screenX = 60,
            screenY = 1465,
        )
        // Before, during, and after <Modal> open/close animation, activityDecor stays stable at (0, 1000)
        // so the origin never jumps even if a newly shown Modal Dialog is unlaid-out at (0, 0) or animating.
        val origin = resolveRootWindowOriginDp(
            pageAttached = true,
            pageScreenX = 60,
            pageScreenY = 1465,
            activityDecor = stableDecor,
            fallbackRoot = fallbackRoot,
            density = 2.5f,
        )
        assertEquals(24f, origin[0], 0.001f)
        assertEquals(186f, origin[1], 0.001f)

        // If activityDecor is not yet laid out (width == 0), fall back to the ready rootView cleanly.
        val unlaidOutDecor = WindowOriginCandidate(
            attached = true,
            laidOut = false,
            width = 0,
            height = 0,
            screenX = 0,
            screenY = 0,
        )
        val fallbackOrigin = resolveRootWindowOriginDp(
            pageAttached = true,
            pageScreenX = 60,
            pageScreenY = 1465,
            activityDecor = unlaidOutDecor,
            fallbackRoot = fallbackRoot,
            density = 2.5f,
        )
        assertEquals(0f, fallbackOrigin[0], 0.001f)
        assertEquals(0f, fallbackOrigin[1], 0.001f)

        // Detached pageScrollView returns (0, 0).
        val detached = resolveRootWindowOriginDp(
            pageAttached = false,
            pageScreenX = 60,
            pageScreenY = 1465,
            activityDecor = stableDecor,
            fallbackRoot = fallbackRoot,
            density = 2.5f,
        )
        assertEquals(0f, detached[0], 0.001f)
        assertEquals(0f, detached[1], 0.001f)
    }

    @Test
    fun offsetRootWithOpaqueHeaderAlignsTouchHoverWheelModalAndDragSubtraction() {
        val density = 2.5f
        // Offset smaller-than-window root card at window (24dp, 130dp) with an opaque 56dp header
        // inside BakeNativeRootView -> pageScrollView sits at (0, 56dp=140px) inside container and
        // at window (24dp=60px, 186dp=465px) relative to Activity decorView at (0, 0).
        val origin = FloatArray(2)
        val stableDecor = WindowOriginCandidate(true, true, 975, 2110, 0, 0)
        resolveRootWindowOriginDpInto(
            pageAttached = true,
            pageScreenX = 60,
            pageScreenY = 465,
            activityDecor = stableDecor,
            fallbackRoot = null,
            density = density,
            out = origin,
        )
        assertEquals(24f, origin[0], 0.001f)
        assertEquals(186f, origin[1], 0.001f)

        // Target sits at (16dp, 20dp) inside pageScrollView -> OS window rect origin = (40dp, 206dp).
        // Pointer lands at local offset (+15dp, +18dp) inside target -> page-local (31dp=77.5px, 38dp=95px).
        val touchOut = FloatArray(2)
        computePagePointerClientDpInto(77.5f, 95f, origin[0], origin[1], density, touchOut)
        assertEquals(55f, touchOut[0], 0.001f)
        assertEquals(224f, touchOut[1], 0.001f)

        // Hover arrives in BakeNativeRootView coords (shifted by opaque header pageTopPx = 140px).
        val hoverOut = FloatArray(2)
        computeContainerPointerClientDpInto(77.5f, 95f + 140f, 0, 140, origin[0], origin[1], density, hoverOut)
        assertEquals(touchOut[0], hoverOut[0], 0.001f)
        assertEquals(touchOut[1], hoverOut[1], 0.001f)

        // Hoisted <Modal> Dialog at full OS window (0, 0): pointer at window (55dp=137.5px, 224dp=560px).
        val modalOut = FloatArray(2)
        computeModalPointerClientDpInto(137.5f, 560f, density, modalOut)
        assertEquals(touchOut[0], modalOut[0], 0.001f)
        assertEquals(touchOut[1], modalOut[1], 0.001f)

        // Per CSSOM View, pageX/Y adds viewport scroll (4dp=10px, 12dp=30px) for BOTH page and modal/fixed.
        val pagePayload = buildPointerEventPayload(1, touchOut[0], touchOut[1], 10, 30, density, 1, "touch", 10L)
        assertEquals(55.0, pagePayload["clientX"] as Double, 0.001)
        assertEquals(224.0, pagePayload["clientY"] as Double, 0.001)
        assertEquals(59.0, pagePayload["pageX"] as Double, 0.001)
        assertEquals(236.0, pagePayload["pageY"] as Double, 0.001)

        val modalPayload = buildPointerEventPayload(1, modalOut[0], modalOut[1], 10, 30, density, 1, "touch", 10L)
        assertEquals(55.0, modalPayload["clientX"] as Double, 0.001)
        assertEquals(224.0, modalPayload["clientY"] as Double, 0.001)
        assertEquals(59.0, modalPayload["pageX"] as Double, 0.001)
        assertEquals(236.0, modalPayload["pageY"] as Double, 0.001)

        // Drag subtraction (clientY - rect.top) stays exact (18dp) even if a toolbar collapses mid-drag
        // (originY moves 186dp -> 130dp while finger stays at window 224dp -> localInPageY grows +56dp).
        val collapsedOut = FloatArray(2)
        computePagePointerClientDpInto(77.5f, 95f + 56f * density, 24f, 130f, density, collapsedOut)
        assertEquals(224f, collapsedOut[1], 0.001f)
        assertEquals(18f, collapsedOut[1] - 206f, 0.001f)
    }
}
