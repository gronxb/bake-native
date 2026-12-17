package com.bakenative

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootBundleLogicTest {
    @Test
    fun hostEventQueueEnqueuesDrainsAndClearsInOrder() {
        val q = BakeHostEventQueue()
        assertEquals(0, q.size)
        assertTrue(q.drain().isEmpty())

        q.enqueue("a", 1)
        q.enqueue("b", null)
        assertEquals(2, q.size)
        val drained = q.drain()
        assertEquals(listOf("a" to 1, "b" to null), drained)
        assertEquals(0, q.size)

        q.enqueue("c", "x")
        q.clear()
        assertEquals(0, q.size)
        assertTrue(q.drain().isEmpty())
    }

    @Test
    fun visibilityTrackerIgnoresUnknownAndDuplicateStates() {
        val tracker = BakeVisibilityTracker()
        val seen = mutableListOf<String>()
        assertEquals("visible", tracker.currentState)
        assertFalse(tracker.transition("visible") { seen.add(it) })
        assertFalse(tracker.transition("background") { seen.add(it) })
        assertTrue(tracker.transition("hidden") { seen.add(it) })
        assertEquals("hidden", tracker.currentState)
        assertFalse(tracker.transition("hidden") { seen.add(it) })
        assertTrue(tracker.transition("visible") { seen.add(it) })
        assertEquals(listOf("hidden", "visible"), seen)
    }

    @Test
    fun allowedModulesAndBootstrapShimPreserveContract() {
        val allowed = collectAllowedModules(listOf("CustomA", "Platform"), setOf("ConstsB"))
        assertTrue(allowed.containsAll(BUILTIN_MODULES))
        assertTrue(allowed.contains("CustomA"))
        assertTrue(allowed.contains("ConstsB"))
        assertEquals(BUILTIN_MODULES.size + 2, allowed.size)

        val shim = buildNativeModulesBootstrapShim()
        assertTrue(shim.contains("globalThis.__bnAllowedModules"))
        assertTrue(shim.contains("globalThis.__bnModuleConstants"))
        assertTrue(shim.contains("globalThis.__bnFailedConstants"))
        assertTrue(shim.contains("if (prop === '\$views')"))
        assertTrue(shim.contains("__bn.invokeModule(prop, k, [])"))
    }

    @Test
    fun readNestedPropScalarHandlesPrimitivesNumbersAndInvalidPaths() {
        val props = mapOf<String, Any?>(
            "user" to mapOf(
                "name" to "Ada",
                "active" to true,
                "id" to 42.0,
                "score" to 3.5,
                "fInt" to 7.0f,
                "fFrac" to 1.25f,
                "intVal" to 9,
                "nestedObj" to mapOf("x" to 1),
            ),
        )
        assertEquals("Ada", readNestedPropScalar(props, "user.name"))
        assertEquals("true", readNestedPropScalar(props, "user.active"))
        assertEquals("42", readNestedPropScalar(props, "user.id"))
        assertEquals("3.5", readNestedPropScalar(props, "user.score"))
        assertEquals("7", readNestedPropScalar(props, "user.fInt"))
        assertEquals("1.25", readNestedPropScalar(props, "user.fFrac"))
        assertEquals("9", readNestedPropScalar(props, "user.intVal"))
        assertNull(readNestedPropScalar(props, "user.nestedObj"))
        assertNull(readNestedPropScalar(props, "user.missing"))
        assertNull(readNestedPropScalar(props, "user.name.deep"))
    }

    @Test
    fun encodeParamsJsonAndExtractPrefetchInputs() {
        assertNull(encodeParamsJson(null))
        assertNull(encodeParamsJson(emptyMap()))
        assertNull(encodeParamsJson(mapOf("" to "ignored")))
        val encoded = encodeParamsJson(mapOf("id" to "123", "" to "skip"))
        assertNotNull(encoded)
        assertEquals("123", JSONObject(encoded!!).getString("id"))

        val extracted = extractPrefetchInputs(
            keysJson = """{"props":["user.id","missing"],"storage":["token","absent"]}""",
            initialProps = mapOf("user" to mapOf("id" to 99.0)),
            readStorageScalar = { key -> if (key == "token") "abc" else null },
        )
        assertNotNull(extracted)
        assertEquals("99", JSONObject(extracted!!.propsJson!!).getString("user.id"))
        assertEquals("abc", JSONObject(extracted.storageJson!!).getString("token"))
        assertNull(extractPrefetchInputs("not-json", null) { null })
    }

    @Test
    fun parseManifestFontEntriesNormalizesUrlsAndFiltersFormats() {
        val manifest = """
            {
              "fonts": [
                {
                  "family": "Inter",
                  "weight": "100 900",
                  "style": "italic",
                  "css": "unicode-range: U+0000-00FF;",
                  "sources": [
                    {"url": "./fonts/inter.woff2"},
                    {"url": "././fonts/Inter-Variable.ttf"},
                    {"url": "/fonts/Inter-Fallback.OTF"}
                  ]
                },
                {
                  "family": "",
                  "weight": "700",
                  "style": "oblique 14deg",
                  "sources": [
                    {"url": "icons.otf"}
                  ]
                },
                {
                  "family": "WoffOnly",
                  "sources": [
                    {"url": "only.woff2"}
                  ]
                }
              ]
            }
        """.trimIndent()
        val entries = parseManifestFontEntries(manifest)
        assertEquals(2, entries.size)
        val first = entries[0]
        assertEquals("Inter", first.family)
        assertEquals("inter", first.familyLower)
        assertEquals(100, first.weightMin)
        assertEquals(900, first.weightMax)
        assertTrue(first.italic)
        assertTrue(first.isVariable)
        assertEquals(listOf(0x00..0xFF), first.unicodeRanges)
        assertEquals(listOf("fonts/Inter-Variable.ttf", "fonts/Inter-Fallback.OTF"), first.candidateUrls)

        val second = entries[1]
        assertEquals("bundled-font-1", second.family)
        assertEquals(700, second.weightMin)
        assertEquals(700, second.weightMax)
        assertTrue(second.italic)
        assertFalse(second.isVariable)
        assertEquals(listOf("icons.otf"), second.candidateUrls)
    }

    @Test
    fun legacyFallbackDevBuildHmrLevelAndMetricsHelpers() {
        assertTrue(shouldFallbackLegacyBaked(false, null, null, "frame.baked"))
        assertFalse(shouldFallbackLegacyBaked(true, null, null, "frame.baked"))
        assertFalse(shouldFallbackLegacyBaked(false, "{}", null, "frame.baked"))
        assertFalse(shouldFallbackLegacyBaked(false, null, "home", "frame.baked"))
        assertFalse(shouldFallbackLegacyBaked(false, null, null, "frames/home.baked"))

        assertEquals(42L, parseDevBuildNumber(42, "10", "5"))
        assertEquals(10L, parseDevBuildNumber(null, " 10 ", "5"))
        assertEquals(5L, parseDevBuildNumber(null, "bad", "5"))
        assertEquals(0L, parseDevBuildNumber(null, null, "notnum"))

        assertEquals(0, resolveHmrLevel(0.0))
        assertEquals(2, resolveHmrLevel(2.0))
        assertEquals(3, resolveHmrLevel(3.0))
        assertEquals(1, resolveHmrLevel(-1.0))
        assertEquals(1, resolveHmrLevel(4.0))

        val afterCommit = metricsAfterBakedCommit(
            current = BakeNativeMetrics(),
            viewsCreated = 18,
            firstCommitMs = 4.25,
            stats = longArrayOf(30L, 45L, 1250L),
        )
        assertTrue(afterCommit.bakedLoaded)
        assertEquals(18, afterCommit.viewsBeforeHermes)
        assertEquals(4.25, afterCommit.firstCommitMs, 0.001)
        assertEquals(1.25, afterCommit.lastLayoutMs, 0.001)
        assertEquals(45L, afterCommit.lastHostCalls)

        val (createdOnAdopt, afterHydrate) = metricsAfterHydrate(
            current = afterCommit,
            viewsCreatedBefore = 18,
            viewsCreatedAfter = 20,
            res = longArrayOf(12000L, 8500L, 18L),
            prefetchesStarted = 3,
            prefetchesClaimed = 2,
        )
        assertEquals(2, createdOnAdopt)
        assertEquals(2, afterHydrate.viewsCreatedOnAdopt)
        assertEquals(18L, afterHydrate.adoptedNodes)
        assertEquals(12.0, afterHydrate.hermesCreateMs, 0.001)
        assertEquals(8.5, afterHydrate.evalMs, 0.001)
        assertEquals(3, afterHydrate.prefetchesStarted)
        assertEquals(2, afterHydrate.prefetchesClaimed)
    }
}
