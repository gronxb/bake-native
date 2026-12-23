package com.bakenative

import android.os.Handler
import android.os.Looper
import java.lang.ref.PhantomReference
import java.lang.ref.ReferenceQueue

/**
 * The native document and JavaScript runtime of one root. A root that nobody holds any more is collected
 * without a call to `destroy()`; its document then ends here, on the main thread where it lives.
 *
 * Nothing in this object may lead to the root: neither [handle] nor [end].
 */
internal class BakeDocumentPeer private constructor(
    root: BakeNativeRootView,
    private var handle: Long,
    private val end: () -> Unit,
) : PhantomReference<BakeNativeRootView>(root, collected) {
    /** The root was destroyed, which frees the document itself. */
    fun destroyed() {
        handle = 0L
        clear()
        peers.remove(this)
    }

    private fun free() {
        val h = handle
        if (h == 0L) return
        destroyed()
        nativeFree(h)
        end()
        appRoots.rootsWereCollected()
    }

    companion object {
        private val collected = ReferenceQueue<BakeNativeRootView>()

        /** Main thread only. A phantom reference works only while something holds it. */
        private val peers = HashSet<BakeDocumentPeer>()
        internal val alive: Int get() = peers.size

        private val watcher by lazy {
            val main = Handler(Looper.getMainLooper())
            Thread({
                while (true) {
                    val peer = collected.remove() as BakeDocumentPeer
                    main.post { peer.free() }
                }
            }, "BakeNative-collected-roots").apply {
                isDaemon = true
                start()
            }
        }

        fun of(root: BakeNativeRootView, handle: Long, end: () -> Unit): BakeDocumentPeer {
            watcher
            return BakeDocumentPeer(root, handle, end).also { peers.add(it) }
        }

        @JvmStatic private external fun nativeFree(handle: Long)
    }
}
