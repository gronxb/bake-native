package com.bakenative

import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File

/**
 * The app of [MemoryWarningInBackgroundDeviceTest], in a process of its own: Android counts the process of the tests as
 * visible to the user and does not tell it that it went to the background.
 *
 * It removes a page, waits, leaves the screen by itself and writes to [notes] what happens. It never calls a trim.
 */
class MemoryPageActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private var page: MemoryPage? = null
    private var before = 0
    private var warned = false

    /** What the system tells the app, beside the listener of the product. */
    private val ear = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
            note("level $level")
            if (level < ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN || warned) return
            warned = true
            countUntilItRises(tries = 50)
        }
        override fun onConfigurationChanged(newConfig: Configuration) = Unit
        @Deprecated("Android calls it before API 34")
        override fun onLowMemory() = Unit
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applicationContext.registerComponentCallbacks(ear)
        val opened = MemoryPage(this)
        page = opened
        main.postDelayed({ opened.open() }, 500)
        main.postDelayed({
            opened.remove()
            before = opened.collections()
            note("removed $before")
        }, 700)
        main.postDelayed({
            note("idle ${opened.collections()}")
            moveTaskToBack(true)
        }, 1700)
        // Also without any warning nothing stays behind.
        main.postDelayed({ finishAndRemoveTask() }, 20_000)
    }

    override fun onStop() {
        super.onStop()
        page?.let { note("stopped ${it.collections()}") }
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        applicationContext.unregisterComponentCallbacks(ear)
        page?.close()
        page = null
        super.onDestroy()
    }

    private fun countUntilItRises(tries: Int) {
        val now = page?.collections() ?: return
        if (now == before && tries > 0) {
            main.postDelayed({ countUntilItRises(tries - 1) }, 100)
            return
        }
        note("end $now")
        finishAndRemoveTask()
    }

    private fun note(line: String) {
        Log.i(MemoryPage.TAG, "the page in the background: $line")
        notes(this).appendText("$line\n")
    }

    internal companion object {
        /** Both processes belong to one app and share its files. */
        fun notes(context: Context) = File(context.filesDir, "memory-page-notes.txt")
    }
}
