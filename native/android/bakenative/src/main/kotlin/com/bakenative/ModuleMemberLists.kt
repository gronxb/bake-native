package com.bakenative

/**
 * By module, the members that a root names. A module that is only a handler cannot name its own, so it has no list.
 *
 * An app can register a module on any thread. Handlers and lists change together in [change], under the lock that
 * [start] and [read] take, so nobody sees one without the other.
 */
internal class ModuleMemberLists(builtin: Map<String, List<String>>) {
    private val lists = HashMap(builtin)
    private var onChange: (() -> Unit)? = null
    private var depth = 0

    /** [work] registers a module. When that changes a list after [start], the page is told once, after the last step. */
    fun change(work: (MutableMap<String, List<String>>) -> Unit) {
        val tell = synchronized(this) {
            val before = if (onChange != null && depth == 0) HashMap(lists) else null
            depth++
            try {
                work(lists)
            } finally {
                depth--
            }
            onChange.takeIf { before != null && before != lists }
        }
        tell?.invoke()
    }

    fun <T> read(work: (Map<String, List<String>>) -> T): T = synchronized(this) { work(lists) }

    /** [work] hands the lists to a page that starts. Every later change calls [onChange]: none is lost in between. */
    fun start(onChange: () -> Unit, work: (Map<String, List<String>>) -> Unit) = synchronized(this) {
        this.onChange = onChange
        work(lists)
    }
}
