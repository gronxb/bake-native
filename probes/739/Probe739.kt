package com.bakenative

/** Only for the probe: cost.sh copies it into the library, for both sides. */
object Probe739 {
    fun commit(root: BakeNativeRootView) {
        root.jniCommit(root.nativeHandle, root.viewportWDp, root.viewportHDp, root.density)
    }

    fun event(root: BakeNativeRootView, name: String, value: Double) {
        root.jniDispatchHostEvent(root.nativeHandle, name, value)
    }
}
