@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.clipboard

import android.content.Context
import android.content.ContextWrapper
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Clipboard.kt's members as JS calls them (`invokeAsync`), over Robolectric's ClipboardManager
 * with synchronous main-thread dispatch so `invokeAsync` never deadlocks on the test thread.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ClipboardTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val m = ClipboardModule(context) { it.run() }

    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun writeAndReadRoundTrip() {
        assertNull(m.invokeAsync("readText"))
        m.invokeAsync("writeText", "hello 🐙\nsecond line")
        assertEquals("hello 🐙\nsecond line", m.invokeAsync("readText"))
        m.invokeAsync("writeText", "replaced")
        assertEquals("replaced", m.invokeAsync("readText"))
        m.invokeAsync("writeText", "")
        assertEquals("", m.invokeAsync("readText"))
    }

    @Test fun missingClipboardServiceFailsClosed() {
        val noService = object : ContextWrapper(context) {
            override fun getSystemService(name: String): Any? =
                if (name == Context.CLIPBOARD_SERVICE) null else super.getSystemService(name)
        }
        val mod = ClipboardModule(noService) { it.run() }
        assertEquals("E_FAILED", code { mod.invokeAsync("writeText", "x") })
        assertEquals("E_FAILED", code { mod.invokeAsync("readText") })
    }

    @Test fun securityAndRuntimeExceptionsMapToErrorCodes() {
        val denied = object : ContextWrapper(context) {
            override fun getSystemService(name: String): Any? {
                if (name == Context.CLIPBOARD_SERVICE) throw SecurityException("denied")
                return super.getSystemService(name)
            }
        }
        val deniedMod = ClipboardModule(denied) { it.run() }
        assertEquals("E_PERMISSION", code { deniedMod.invokeAsync("writeText", "x") })
        assertEquals("E_PERMISSION", code { deniedMod.invokeAsync("readText") })

        val broken = object : ContextWrapper(context) {
            override fun getSystemService(name: String): Any? {
                if (name == Context.CLIPBOARD_SERVICE) throw IllegalStateException("binder dead")
                return super.getSystemService(name)
            }
        }
        val brokenMod = ClipboardModule(broken) { it.run() }
        assertEquals("E_FAILED", code { brokenMod.invokeAsync("writeText", "x") })
        assertEquals("E_FAILED", code { brokenMod.invokeAsync("readText") })
    }

    @Test fun badArgumentsFailClosed() {
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeText") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeText", 42) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeText", null) })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("writeText", "a", "b") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("readText", true) })
    }
}
