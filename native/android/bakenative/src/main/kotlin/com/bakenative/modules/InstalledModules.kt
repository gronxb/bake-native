package com.bakenative.modules

/** The modules of one root, and how each lets go of what it holds when the root's document ends. */
internal class InstalledModules(
    private val onMain: (() -> Unit) -> Unit,
    private val onFailure: (BakeNativeModule, Exception) -> Unit,
) {
    private val modules = ArrayList<BakeNativeModule>()

    /** How many documents have ended. Written on the main thread, read where a call settles. */
    @Volatile private var ends = 0

    fun add(module: BakeNativeModule) {
        if (modules.none { it === module }) modules.add(module)
    }

    fun releaseAll() {
        ends++
        modules.forEach(::release)
    }

    /**
     * The promise of a call into [module]. A call can open something after [releaseAll] released the
     * module, such as a recorder that takes a moment. So a call that outlives its document releases
     * the module once more.
     */
    fun promise(module: BakeNativeModule, resolve: (Any?) -> Unit, reject: (String) -> Unit): PromiseHandle {
        val began = ends
        val settled = { if (ends != began) onMain { release(module) } }
        return PromiseHandle({ resolve(it); settled() }, { reject(it); settled() })
    }

    private fun release(module: BakeNativeModule) {
        try {
            module.releaseResources()
        } catch (error: Exception) {
            onFailure(module, error)
        }
    }
}
