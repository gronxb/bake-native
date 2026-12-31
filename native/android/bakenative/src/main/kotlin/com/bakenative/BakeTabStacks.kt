package com.bakenative

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import androidx.activity.OnBackPressedCallback
import androidx.fragment.app.FragmentActivity

/** The stack of one tab. The selected tab is the primary fragment of its manager. */
internal class BakeTabFragment : BakeStackFragment() {
    val rootKey get() = "bn-root-" + requireArguments().getString("tab")
    override val staysPrimary: Boolean get() = true

    /** The other tabs of this root, and this one. */
    var tabs: () -> Iterable<BakeTabFragment> = { emptyList() }
    override val siblings get() = tabs()
}

internal class BakeTabStacks(
    private val activity: FragmentActivity,
    private val root: View,
    private val find: (String) -> View?,
    private val popped: (String) -> Unit,
    private val entered: (String) -> Unit,
    private val templates: Map<String, (Map<*, *>) -> BakeScreenTransition>,
    private val show: (View?) -> Unit,
    private val onTabBarHostChanged: (ViewGroup?) -> Unit = {},
    private val onBackToFirstTab: (() -> Boolean)? = null,
    private val onSyncPageHeader: ((BakePageContainer, View, Boolean) -> Unit)? = null,
    private val findWithin: (scope: String, id: String) -> View? = { _, id -> find(id) },
    private val prevented: (String) -> Unit = {},
) {
    private class Tab(val id: String, val host: BakeTabFragment) {
        lateinit var stack: BakeScreenStack
        var page: View? = null
    }
    private val tabs = mutableMapOf<String, Tab>()
    private var initialTab: String? = null

    /** The tab whose page the header and the tab bar follow. */
    private var shown: Tab? = null
    private val firstTabBackCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (canPop() || onBackToFirstTab?.invoke() != true) {
                isEnabled = false
                activity.onBackPressedDispatcher.onBackPressed()
                syncBackCallback()
            }
        }
    }

    /** The innermost stack that is active and that JavaScript did not hide. */
    private val active: Tab?
        get() = innermost(tabs.values.filter { it.host.isActive && isShown(it) }, { it.host.selection }, ::outer)

    val hasActiveTab: Boolean get() = active != null

    private fun outer(tab: Tab): Tab? = generateSequence(tab.host.outer) { it.outer }
        .firstNotNullOfOrNull { host -> tabs.values.firstOrNull { it.host === host } }

    /** The active stack and those around it, outwards. */
    private fun activeAndAround(): Sequence<Tab> = generateSequence(active, ::outer)

    private fun isShown(tab: Tab): Boolean = generateSequence<View>(tab.host.view) { it.parent as? View }
        .takeWhile { it !== root }.all { it.visibility == View.VISIBLE }

    fun canPop(): Boolean = activeAndAround().any { it.stack.canPop() }

    private fun syncBackCallback() {
        val tab = activeAndAround().lastOrNull()
        // A stack in a page of the first tab can come before that tab.
        if (tab != null && tabs[initialTab]?.let(::outer) != null) initialTab = tab.id
        firstTabBackCallback.isEnabled =
            onBackToFirstTab != null &&
            tab != null &&
            initialTab != null &&
            tab.id != initialTab &&
            tab.host.isInView &&
            !canPop()
    }

    /** After a stack came, went, or covered another one: the header and the tab bar follow the one that is active now. */
    private fun follow() {
        val tab = active
        if (tab !== shown) {
            shown = tab
            if (tab != null) {
                show(tab.page ?: find(tab.host.rootKey))
                tab.stack.syncTabBarOwnership()
            }
        }
        syncBackCallback()
    }

    /** The page of the stack without an id changed. The stacks in it are covered now, or free again. */
    fun pageAroundChanged() = follow()

    /** Pops the innermost stack that can go back. False when none can. */
    fun pop(): Boolean {
        val tab = activeAndAround().firstOrNull { it.stack.canPop() } ?: return false
        tab.stack.popByUser()
        return true
    }

    /** The id of another active stack beside this one, not in a page of it or around it. Only development asks. */
    private fun beside(id: String): String? {
        val shown = tabs.values.filter { it.host.isInFront && isShown(it) }
        val tab = shown.firstOrNull { it.id == id } ?: return null
        return shown.firstOrNull { it !== tab && it.host.outer === tab.host.outer }?.id
    }

    fun syncPageHeaders() {
        for (tab in tabs.values) tab.stack.syncPageHeaders()
    }

    fun syncActiveTabBarOwnership() {
        active?.stack?.syncTabBarOwnership()
    }

    fun pageContainerFor(page: View?): BakePageContainer? {
        if (page == null) return null
        for (tab in tabs.values) {
            tab.stack.pageContainerFor(page)?.let { return it }
        }
        return null
    }

    fun activePageContainer(): BakePageContainer? =
        activeAndAround().firstNotNullOfOrNull { it.stack.activePageContainer() }

    init {
        activity.onBackPressedDispatcher.addCallback(firstTabBackCallback)
    }

    private fun mount(id: String): Tab? {
        val slot = find("bn-tab-" + id) as? ViewGroup ?: return null
        val manager = nearestFragmentManager(root, activity) ?: return null
        val host = BakeTabFragment().apply { arguments = Bundle().apply { putString("tab", id) } }
        val tab = Tab(id, host)
        tab.stack = BakeScreenStack(activity, root, find, popped, entered, templates, { page ->
            tab.page = page
            if (active === tab) shown = null
            follow()
        }, host, onTabBarHostChanged = { hostView ->
            if (active === tab) onTabBarHostChanged(hostView)
        }, isActive = { active === tab }, onStackChanged = ::follow, onSyncPageHeader = onSyncPageHeader,
            findWithin = findWithin, prevented = prevented)
        if (!host.mount(manager, slot, "bn-tab-" + id, onEnded = tab.stack::hostEnded)) return null
        host.onHidden = ::follow
        host.tabs = { tabs.values.map { it.host } }
        if (tabs.isEmpty()) initialTab = id
        tabs[id] = tab
        return tab
    }

    fun call(args: List<Any?>): Any {
        val id = args.getOrNull(0) as? String ?: return false
        val action = args.getOrNull(1) as? String ?: return false
        if (action == "reset") {
            val wasActive = active?.id == id
            val tab = tabs.remove(id) ?: return Unit
            if (tabs.isEmpty()) initialTab = null
            if (wasActive && !hasActiveTab) {
                show(null)
                onTabBarHostChanged(null)
            }
            tab.stack.dispose()
            follow()
            return Unit
        }
        if (action == "deactivate") {
            val wasActive = active?.id == id
            tabs[id]?.host?.deselect()
            if (wasActive && !hasActiveTab) onTabBarHostChanged(null)
            follow()
            return Unit
        }
        if (action == "beside") return beside(id) ?: false
        val known = tabs[id]
        if (known == null && action != "activate") return false
        // A tab whose fragment ended with the host's Fragment starts again at its first page.
        val tab = known?.takeIf { it.host.isAdded } ?: mount(id) ?: return false
        if (action == "activate") {
            if (!tab.host.select()) return false
            tab.host.fit()
            shown = null
            follow()
            return Unit
        }
        val payload = args.getOrNull(2) as? Map<*, *> ?: emptyMap<String, Any>()
        val option = if (action == "preventDismiss") payload["on"] else payload["template"]
        val result = tab.stack.call(action, listOf(payload["key"], option, payload))
        follow()
        return result
    }

    fun reset() {
        tabs.keys.toList().forEach { call(listOf(it, "reset")) }
        initialTab = null
        syncBackCallback()
    }

    fun dispose() {
        reset()
        firstTabBackCallback.remove()
    }
}
