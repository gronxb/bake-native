package com.bakenative

import java.util.Collections
import java.util.WeakHashMap

/** The images that loaded or failed before JavaScript could hear it. Each is asked again when it can. */
internal class BakeEarlyImages {
    /** Whether an event of a node reaches JavaScript now. */
    var jsListens: () -> Boolean = { true }
    private val waiting = Collections.newSetFromMap(WeakHashMap<BakeImageView, Boolean>())

    /** Whether [image] must keep its event for later. */
    fun holds(image: BakeImageView): Boolean {
        if (jsListens()) return false
        waiting.add(image)
        return true
    }

    /** JavaScript listens now. Each image tells it in a later turn of the main loop. */
    fun tell() {
        for (image in waiting.toList()) image.tellLoadAgain()
        waiting.clear()
    }
}
