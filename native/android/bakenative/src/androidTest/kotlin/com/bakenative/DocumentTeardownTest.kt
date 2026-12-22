package com.bakenative

import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.BakeNativeSubscription
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DocumentTeardownTest {
    @Test fun reloadUnsubscribesAndDropsLateRecorderResult() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val subscriptions = mutableListOf<Boolean>()
        val stops = mutableListOf<(Any?) -> Unit>()
        val results = mutableListOf<String>()
        lateinit var root: BakeNativeRootView
        instrumentation.runOnMainSync {
            root = BakeNativeRootView(instrumentation.targetContext)
        }
        try {
            instrumentation.runOnMainSync {
                var cancelled = 0
                root.registerModule(object : BakeNativeSpecModule("Source") {
                    override fun members() = listOf(
                        BakeNativeGenerated.event("onTick", "number") {
                            BakeNativeSubscription { cancelled++ }
                        },
                    )
                })
                root.registerModule("Recorder") { method, args ->
                    when (method) {
                        "onLevel" -> subscriptions.add(args.first() as Boolean)
                        "result" -> results.add(args.first() as String)
                        else -> null
                    }
                }
                root.registerAsyncModule("Recorder") { method, _, resolve, _ ->
                    assertEquals("stop", method)
                    stops.add(resolve)
                }
                val js = """
                    __bn.invokeModule('Recorder', 'onLevel', [true]);
                    globalThis.__bakeUnmount = function () {
                        __bn.invokeModule('Recorder', 'onLevel', [false]);
                        __bn.invokeModule('Recorder', 'stop', []).catch(function () {});
                        __bn.invokeModule('Source', 'onTick', [true]);
                        __bn.invokeModule('HttpStream', 'open', ['https://127.0.0.1:1/']);
                        const opened = __bn.invokeModule('WebSocket', 'open', [42, 'wss://127.0.0.1:1/', []]);
                        if (opened === true) __bn.invokeModule('Recorder', 'result', ['stopped']);
                    };
                """.trimIndent()
                root.loadBundle(null, js.toByteArray(), 390f, 844f)
                root.resetForReload(root.nativeHandle)
                assertEquals(listOf(true, false), subscriptions)
                assertEquals(1, cancelled)
                assertTrue(root.moduleSubscriptions.isEmpty())
                assertTrue(root.host.activeHttpStreams.isEmpty())
                assertEquals(false, root.host.webSockets.invoke("close", listOf(42))[1])
                assertEquals(listOf("stopped"), results)
                val next = """
                    __bn.invokeModule('Recorder', 'stop', []).then(function (v) {
                        __bn.invokeModule('Recorder', 'result', [v]);
                    });
                """.trimIndent()
                root.loadBundle(null, next.toByteArray(), 390f, 844f)
                assertEquals(2, stops.size)
                stops[0]("stale")
                stops[1]("fresh")
            }
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync { assertEquals(listOf("stopped", "fresh"), results) }
        } finally {
            instrumentation.runOnMainSync { root.destroy() }
        }
    }
}
