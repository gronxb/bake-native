package com.bakenative

import android.os.Looper

/** What a root knows of its modules, by module. */
internal class ModuleMembers(
    /** The members that a module names. A module that is only a handler cannot name its own, so it has no list. */
    val lists: HashMap<String, List<String>>,
    val constants: HashMap<String, Map<String, Any?>> = HashMap(),
    /** The constants that threw: the handler of the module throws the same error when JavaScript reads one. */
    val failed: HashMap<String, List<String>> = HashMap(),
) {
    fun copy() = ModuleMembers(HashMap(lists), HashMap(constants), HashMap(failed))
}

/**
 * The [ModuleMembers] of one root, and the one place that hands them to its page.
 *
 * An app can register a handler on any thread. Handlers and members change together in [change], under the lock that a
 * page takes to copy them, so nobody sees one without the other. Under this lock runs no JNI, no JavaScript and no code
 * of the app, not even a method of its constants: that code can wait for a thread that waits for this lock.
 */
internal class ModuleMemberLists(builtin: Map<String, List<String>>, private val postMain: (() -> Unit) -> Unit) {
    private val now = ModuleMembers(HashMap(builtin))
    private var depth = 0
    private var setGlobal: ((String, Any) -> Unit)? = null

    /** On the main thread, while [write] runs. It reads constants of the app, whose code can register a module. */
    private var writing = false

    /** [work] registers a module. A page that runs hears of it once, after the last step. */
    fun change(work: (ModuleMembers) -> Unit) {
        val tell = synchronized(this) {
            depth++
            try {
                work(now)
            } finally {
                depth--
            }
            depth == 0 && setGlobal != null
        }
        if (tell) changed()
    }

    fun <T> read(work: (ModuleMembers) -> T): T = synchronized(this) { work(now) }

    /** A page starts, and [setGlobal] sets a global of it. Every later [change] reaches it too: none is lost in between. */
    fun start(handlers: () -> Set<String>, setGlobal: (String, Any) -> Unit) {
        val (names, members) = synchronized(this) {
            this.setGlobal = setGlobal
            collectAllowedModules(handlers(), now.constants.keys) to now.copy()
        }
        setGlobal("__bnAllowedModules", names)
        write(setGlobal, members)
    }

    /**
     * The page runs on the main thread, so what another thread registers is there after the next turn. The copy is made
     * here, when it is written: the last write is the newest state, in whatever order the turns come.
     */
    private fun changed() {
        if (Looper.myLooper() != Looper.getMainLooper() || writing) return postMain(::changed)
        val (setGlobal, members) = read { setGlobal to it.copy() }
        write(setGlobal ?: return, members)
    }

    private fun write(setGlobal: (String, Any) -> Unit, members: ModuleMembers) {
        writing = true
        try {
            setGlobal("__bnAllowedMethods", members.lists)
            setGlobal("__bnModuleConstants", members.constants)
            setGlobal("__bnFailedConstants", members.failed)
        } finally {
            writing = false
        }
    }
}
