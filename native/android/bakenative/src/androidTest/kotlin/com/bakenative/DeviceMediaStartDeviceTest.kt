package com.bakenative

import android.content.Intent
import android.os.Build
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Run by itself in a new instrumentation process. No warm-up, video, thresholds or repeated samples. */
class DeviceMediaStartDeviceTest {
    @Test
    fun firstMediaReadOnTheUiThread() {
        assumeTrue("Media startup probe targets API 28 and 34", Build.VERSION.SDK_INT == 28 || Build.VERSION.SDK_INT == 34)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK),
        )
        var sample: Result<Int>? = null
        instrumentation.runOnMainSync {
            sample = runCatching {
                try {
                    val wall = SystemClock.elapsedRealtimeNanos()
                    val cpu = Debug.threadCpuTimeNanos()
                    val bits = deviceMediaNow(activity)
                    val cpuNs = Debug.threadCpuTimeNanos() - cpu
                    val wallNs = SystemClock.elapsedRealtimeNanos() - wall
                    Log.i("MediaStart", "firstRead wallNs=$wallNs cpuNs=$cpuNs bits=$bits " +
                        "reduced=${bits and 1 != 0} hover=${bits and 2 != 0} pointer=${bits and 12} " +
                        "anyHover=${bits and 16 != 0} anyPointer=${bits and 96}")

                    // The constructor synchronizes the document. A separate setter call therefore
                    // measures only the unchanged-value path, not JNI initialization or full startup.
                    val root = BakeNativeRootView(activity)
                    try {
                        check(root.nativeHandle != 0L && root.environment.media == bits) {
                            "first read=$bits, root=${root.environment.media}, hasDocument=${root.nativeHandle != 0L}"
                        }
                        val handle = root.nativeHandle
                        val setterWall = SystemClock.elapsedRealtimeNanos()
                        val setterCpu = Debug.threadCpuTimeNanos()
                        root.nativeSetDeviceMedia(handle, bits)
                        val setterCpuNs = Debug.threadCpuTimeNanos() - setterCpu
                        val setterWallNs = SystemClock.elapsedRealtimeNanos() - setterWall
                        Log.i("MediaStart", "unchangedSetter wallNs=$setterWallNs cpuNs=$setterCpuNs")
                    } finally {
                        root.destroy()
                    }
                    bits
                } finally {
                    activity.finishAndRemoveTask()
                }
            }
        }
        val bits = checkNotNull(sample).getOrThrow()
        assertEquals("full motion, no primary hover, coarse pointer", 8, bits and 15)
        assertTrue("touch is available", bits and 64 != 0)
    }
}
