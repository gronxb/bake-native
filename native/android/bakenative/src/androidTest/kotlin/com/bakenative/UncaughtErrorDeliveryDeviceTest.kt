package com.bakenative

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class UncaughtErrorDeliveryDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @Test fun aThrowAfterTheFirstScreenWithThePanel() = checkDelivery(true)
    @Test fun aThrowAfterTheFirstScreenWithoutThePanel() = checkDelivery(false)

    private fun checkDelivery(shows: Boolean) {
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val heard = mutableListOf<String>()
        val failure = "failure during hydration " + "x".repeat(6000) + " 끝표식"
        val bundle = "throw new Error('$failure');".toByteArray()
        val root = main { BakeNativeRootView(activity) }
        try {
            main {
                activity.setContentView(root)
                root.onUncaughtError = { heard += it }
                root.showsUncaughtErrors = shows
                root.holdHydration = true
                root.loadBundle(firstScreen(bundle), bundle, 280f, 160f)
            }
            instrumentation.waitForIdleSync()
            assertTrue(main { root.isSnapshotHeld })
            assertTrue(main { heard.isEmpty() })
            main { root.hydrate() }
            instrumentation.waitForIdleSync()
            val message = main { heard.single() }
            assertTrue(message, message.startsWith("Uncaught ") && message.contains(failure))
            val expected = if (shows) message.take(BakeUncaughtErrors.MAX_CHARS) else null
            assertEquals(expected, main { root.uncaughtErrorPanel?.view?.text?.toString() })
        } finally {
            main {
                root.destroy()
                activity.finish()
            }
        }
    }

    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    /** A binary `.baked` file for this bundle with one 20 dp tall box. */
    private fun firstScreen(bundle: ByteArray): ByteArray {
        val nodes = 80
        val styles = nodes + 48
        val end = styles + 12
        var identity = -0x340d631b7bdddcdbL
        for (byte in bundle.takeLast(20)) identity = (identity xor (byte.toLong() and 0xff)) * 0x100000001b3L
        val out = ByteBuffer.allocate(end).order(ByteOrder.LITTLE_ENDIAN)
        out.putInt(BAKED_MAGIC).putShort(2).putShort(0).putInt(1).putShort(3).putShort(4).putLong(identity)
        out.putFloat(280f).putFloat(160f).putInt(nodes).putInt(styles).putInt(end).putInt(0).putInt(end).putInt(0)
        out.putInt(1).putInt(end).putInt(0)
        out.position(nodes)
        out.putInt(0).putInt(-1).putInt(0).putShort(1)
        out.position(styles)
        out.putShort(4).put(0).put(0).putDouble(20.0)
        return out.array()
    }

    private companion object {
        const val BAKED_MAGIC = 0x42324E42
    }
}
