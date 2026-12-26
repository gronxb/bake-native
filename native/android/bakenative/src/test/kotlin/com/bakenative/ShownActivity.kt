package com.bakenative

import android.app.Activity
import org.junit.rules.ExternalResource
import org.robolectric.Robolectric

/**
 * An activity on the screen for one test, destroyed after it. RecyclerView keeps each list that is still in a window in
 * a list of its thread, and with it the test, its views and the theme of its activity until the JVM ends.
 */
class ShownActivity : ExternalResource() {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    val activity: Activity = controller.get()

    override fun after() {
        controller.pause().stop().destroy()
    }
}
