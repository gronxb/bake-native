package com.bakenative.modules

/** The modules of one root, and how each lets go of what it holds when the root's document ends. */
internal class InstalledModules(
    private val onMain: (() -> Unit) -> Unit,
    private val onFailure: (BakeNativeModule, Exception) -> Unit,
) {
    private val modules = ArrayList<BakeNativeModule>()

    /** Stands for the document of now. Written on the main thread, read where a call settles. */
    @Volatile private var document = Any()

    fun add(module: BakeNativeModule) = synchronized(modules) {
        if (modules.none { it === module }) modules.add(module)
    }

    /** JavaScript of the current document calls [module]. */
    fun use(module: BakeNativeModule) {
        module.lastDocument = document
    }

    fun releaseAll() {
        document = Any()
        modules.forEach(::release)
    }

    /**
     * JavaScript that still ran when the document ended has returned. It can have opened something,
     * so what it called is released once more.
     */
    fun releaseUsedSinceTheEnd() {
        val used = modules.filter { it.lastDocument === document }
        document = Any()
        used.forEach(::release)
    }

    /**
     * The promise of a call into [module]. A call can open something after [releaseAll] released the
     * module, such as a recorder that takes a moment. So a call that outlives its document releases
     * the module once more, unless a newer document has used the same module since: what it holds
     * now may be that one's.
     */
    fun promise(module: BakeNativeModule, resolve: (Any?) -> Unit, reject: (String) -> Unit): PromiseHandle {
        val began = document
        module.lastDocument = began
        val settled = { if (document !== began) onMain { if (module.lastDocument === began) release(module) } }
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
