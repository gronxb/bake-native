package com.bakenative

import com.sun.net.httpserver.HttpServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.lang.ref.WeakReference
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ThreadPoolExecutor

/** The clean-up of prefetched requests that no page took must not keep a closed root alive (#739). */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class PrefetchHoldTest {
    private val answer = CountDownLatch(1)
    private val pool = Executors.newCachedThreadPool()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        executor = pool
        createContext("/ready") { it.sendResponseHeaders(200, -1); it.close() }
        createContext("/slow") { answer.await(); it.close() }
        start()
    }

    @After
    fun tearDown() {
        answer.countDown()
        server.stop(0)
        pool.shutdownNow()
        NativeCalls.reset()
    }

    private fun loadedRoot(): BakeNativeRootView {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.loadBundle(null, ByteArray(1), 210f, 130f)
        assertTrue("SETUP: the app did not start", root.hermesStarted)
        return root
    }

    private fun store(path: String) = BakePrefetchStore(postMain = { it.run() }, dispatchEvent = { _, _ -> }).apply {
        val url = "http://127.0.0.1:${server.address.port}$path"
        startFromResolvedJson("""[{"method":"GET","url":"$url","headers":{},"credentials":"same-origin","ttlMs":15000}]""")
        assertEquals("SETUP: requests", 1, startedCount)
    }

    private fun requests(store: BakePrefetchStore) = BakePrefetchStore::class.java.getDeclaredField("netPool")
        .apply { isAccessible = true }.get(store) as ThreadPoolExecutor

    private fun waitFor(what: String, seconds: Int = 5, done: () -> Boolean) {
        val end = System.nanoTime() + seconds * 1_000_000_000L
        while (!done()) {
            assertTrue("$what: not within $seconds s", System.nanoTime() < end)
            Thread.sleep(5)
        }
    }

    /** Fails also if the look took so long that a timer of [timerMs] could have ended and let go. */
    private fun assertNotHeld(name: String, timerMs: Long, reference: () -> WeakReference<Any>) {
        val start = System.nanoTime()
        val held = stillHeld(mapOf(name to reference()), attempts = 20)
        assertTrue("SETUP: too slow", System.nanoTime() - start < timerMs * 1_000_000)
        assertEquals("held", emptyList<String>(), held)
    }

    @Test
    fun aRootWithoutPrefetchesIsNotHeldAfterItsLoad() =
        assertNotHeld("root", timerMs = 3_000) { WeakReference(loadedRoot()) }

    @Test
    fun aRequestThatNobodyTookDoesNotHoldItsStore() = assertNotHeld("store", timerMs = 60_000) {
        val store = store("/ready")
        waitFor("SETUP: the answer") { requests(store).completedTaskCount == 1L }
        store.scheduleGraceCleanup(60_000)
        WeakReference(store)
    }

    /** The request still runs, so its clean-up must come, also when nothing else holds the store. */
    @Test
    fun aRequestWithoutAnswerEndsWithTheCleanUp() {
        val requests = store("/slow").let {
            it.scheduleGraceCleanup(200)
            requests(it)
        }
        System.gc()
        // The request and its disconnect.
        waitFor("the end of the request") { requests.completedTaskCount == 2L }
    }

    @Test
    fun theCleanUpLeavesNoThreadBehind() {
        fun cleaners() = Thread.getAllStackTraces().keys.filter { it.name == "BakePrefetch-cleanup" && it.isAlive }.toSet()
        val before = cleaners()
        val store = store("/slow")
        store.scheduleGraceCleanup(200)
        val own = cleaners() - before
        assertEquals("SETUP: threads of this store", 1, own.size)
        waitFor("the end of the thread") { own.none { it.isAlive } }
        assertEquals("the request is still there", 0, requests(store).activeCount)
    }
}
