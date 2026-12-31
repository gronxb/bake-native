package com.bakenative

import android.content.Context
import android.content.res.Configuration
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement

/**
 * Runs the cases of a host test on a device. Robolectric has one native text library for all API levels below 35, so
 * only a device shows the letter widths and the line ends of Android 9. Views live on the main thread, so each test runs
 * there. `adb logcat -s TextOnDevice` has the numbers.
 */
class TextOnDevice : TestRule {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** The context of the views, at the density of [screen]. */
    lateinit var context: Context
        private set

    val density get() = context.resources.displayMetrics.density

    /** From now on the screen has [dpi] dots per inch: 160 for one device pixel in each dp. */
    fun screen(dpi: Int) {
        val target = instrumentation.targetContext
        context = target.createConfigurationContext(Configuration(target.resources.configuration).apply { densityDpi = dpi })
        check(density == dpi / 160f) { "SETUP: the density is $density at $dpi dpi" }
    }

    /** A font of the test APK as a file. */
    fun font(asset: String): File = File(instrumentation.targetContext.cacheDir, "text-on-device-$asset").apply {
        if (!exists()) writeBytes(instrumentation.context.assets.open(asset).use { it.readBytes() })
    }

    fun say(text: String) {
        Log.i("TextOnDevice", text)
    }

    override fun apply(base: Statement, description: Description) = object : Statement() {
        override fun evaluate() {
            var failure: Throwable? = null
            instrumentation.runOnMainSync {
                screen(160)
                say("${description.methodName}: starts")
                failure = runCatching { base.evaluate() }.exceptionOrNull()
            }
            failure?.let { throw it }
        }
    }
}
