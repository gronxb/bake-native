package com.bakenative

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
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
                        __bn.invokeModule('Recorder', 'result', ['stopped']);
                    };
                """.trimIndent()
                root.loadBundle(null, js.toByteArray(), 390f, 844f)
                root.resetForReload(root.nativeHandle)
                assertEquals(listOf(true, false), subscriptions)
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
