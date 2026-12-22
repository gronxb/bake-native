package com.bakenative

import android.os.Looper
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.BakeNativeSubscription
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ModuleRegistrationTest {
    @Test
    fun throwingConstantsDoNotPreventOtherMembersFromInstalling() {
        var reads = 0
        val module = object : BakeNativeSpecModule("Account") {
            override fun members() = listOf(
                BakeNativeGenerated.constant("token", "string") {
                    reads++
                    throw BakeNativeModuleError("E_LOCKED", "locked")
                },
                BakeNativeGenerated.constant("version", "string") { "1" },
                BakeNativeGenerated.constant("unsupported", "string") { throw NotImplementedError("not available") },
                BakeNativeGenerated.function("current", emptyList(), "string") { "guest" },
            )
        }
        val root = testRoot()
        try {
            root.registerModule(module)
            repeat(2) {
                val result = root.host.invokeModuleWithReqId(0, "Account", "token")
                assertEquals(-1, result[0])
                assertEquals("E_LOCKED: locked", result[1])
            }
            assertEquals(1, reads)
            val unsupported = root.host.invokeModuleWithReqId(0, "Account", "unsupported")
            assertEquals(-1, unsupported[0])
            assertTrue(unsupported[1].toString().startsWith("E_NATIVE: "))
            assertEquals("guest", root.host.invokeModule("Account", "current"))
        } finally {
            root.destroy()
        }
    }

    @Test
    fun asyncThrowRejectsOnceOnMainAndCannotOverrideAnEarlierResult() {
        val root = testRoot()
        try {
            val results = mutableListOf<Pair<Boolean, Any?>>()
            root.host.onSettlePromise = { _, ok, value ->
                assertEquals(Looper.getMainLooper(), Looper.myLooper())
                results.add(ok to value)
            }
            root.registerAsyncModule("Account") { method, _, resolve, _ ->
                if (method == "first") Thread { resolve("first") }.apply { start() }.join()
                if (method == "unsupported") throw AssertionError("unsupported")
                throw BakeNativeModuleError("E_LOCKED", "locked")
            }
            assertEquals(2, root.host.invokeModuleWithReqId(1, "Account", "fail")[0])
            assertEquals(2, root.host.invokeModuleWithReqId(2, "Account", "first")[0])
            assertEquals(2, root.host.invokeModuleWithReqId(3, "Account", "unsupported")[0])
            assertTrue(results.isEmpty())
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(listOf(false to "E_LOCKED: locked", true to "first", false to "E_NATIVE: unsupported"), results)
        } finally {
            root.destroy()
        }
    }

    @Test
    fun teardownCancelsSubscriptionsStartedByCleanup() {
        val root = testRoot()
        var cancelled = 0
        val fetch = ActiveHttpStream()
        root.registerModule(object : BakeNativeSpecModule("Source") {
            override fun members() = listOf(
                BakeNativeGenerated.event("onTick", "number") {
                    BakeNativeSubscription { cancelled++ }
                },
            )
        })
        try {
            root.host.activeFetches[99] = fetch
            root.releaseDocument {
                root.host.invokeModule("Source", "onTick", listOf(true))
                assertEquals(1, root.moduleSubscriptions.size)
            }
            assertTrue(fetch.cancelled.get())
            assertTrue(root.host.activeFetches.isEmpty())
            assertEquals(1, cancelled)
            assertTrue(root.moduleSubscriptions.isEmpty())
        } finally {
            root.destroy()
        }
    }

    @Test
    fun queuedCleartextFailureCannotReachTheNextDocument() {
        val root = testRoot()
        val errors = mutableListOf<String?>()
        // Observe delivery before the test root's missing JNI handle can mask a stale result.
        val resolve: (Int, Int, Map<String, String>, ByteArray, String?) -> Unit =
            { _, _, _, _, error -> errors.add(error) }
        ReflectionHelpers.setField(root.host, "onResolveFetch", resolve)
        fun request() = root.host.startHttp(7, "http://example.com", "GET", "{}", ByteArray(0), 0, false)
        try {
            request()
            root.releaseDocument {}
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(errors.isEmpty())

            request()
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(listOf("Cleartext HTTP disabled"), errors)
        } finally {
            root.destroy()
        }
    }

    private fun testRoot(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    private class Catalog(val client: () -> String) : BakeNativeSpecModule("Catalog") {
        override fun members() = listOf(
            BakeNativeGenerated.function("current", emptyList(), "string") { client() },
            BakeNativeGenerated.asyncFunction("lookup", listOf(BakeNativeMember.Parameter("id", "string", false)), "string") {
                client() + "/" + it.first()
            },
        )
    }

    @Test
    fun sameSpecUsesEachRootsClientAndRejectsExtraArguments() {
        val roots = listOf("first", "second").map { id ->
            testRoot().apply { registerModule(Catalog { id }) }
        }
        try {
            val host = roots.first().host
            assertEquals("first", host.invokeModule("Catalog", "current"))
            assertEquals("second", roots.last().host.invokeModule("Catalog", "current"))
            val results = mutableMapOf<Long, Pair<Boolean, Any?>>()
            host.onSettlePromise = { id, ok, value -> results[id] = ok to value }
            assertEquals(2, host.invokeModuleWithReqId(1, "Catalog", "lookup", listOf("monthly"))[0])
            assertEquals(2, host.invokeModuleWithReqId(2, "Catalog", "lookup", listOf("a", "b"))[0])
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
            while (results.size < 2 && System.nanoTime() < deadline) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.yield()
            }
            assertEquals(true to "first/monthly", results[1L])
            assertEquals(false, results[2L]?.first)
            assertTrue(results[2L]?.second.toString().startsWith("E_ARGUMENT"))
        } finally {
            roots.forEach { it.destroy() }
        }
    }
}
