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
    private class Tab(val host: BakeTabFragment) {
        lateinit var stack: BakeScreenStack
        var page: View? = null
    }
    private val tabs = mutableMapOf<String, Tab>()
    private var initialTab: String? = null
    private var active: String? = null
    private val firstTabBackCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (canPopActive() || onBackToFirstTab?.invoke() != true) {
                isEnabled = false
                activity.onBackPressedDispatcher.onBackPressed()
                syncBackCallback()
            }
        }
    }

    val hasActiveTab: Boolean get() = active != null

    fun canPopActive(): Boolean = active?.let { tabs[it]?.stack?.canPop() } == true

    private fun syncBackCallback() {
        firstTabBackCallback.isEnabled =
            onBackToFirstTab != null &&
            active != null &&
            initialTab != null &&
            active != initialTab &&
            tabs[active]?.host?.isInView != false &&
            !canPopActive()
    }

    fun popActive() {
        val id = active ?: return
        val tab = tabs[id] ?: return
        if (tab.stack.canPop()) tab.stack.popByUser()
    }

    fun syncPageHeaders() {
        for (tab in tabs.values) tab.stack.syncPageHeaders()
    }

    fun syncActiveTabBarOwnership() {
        active?.let { tabs[it]?.stack?.syncTabBarOwnership() }
    }

    fun pageContainerFor(page: View?): BakePageContainer? {
        if (page == null) return null
        for (tab in tabs.values) {
            tab.stack.pageContainerFor(page)?.let { return it }
        }
        return null
    }

    fun activePageContainer(): BakePageContainer? = active?.let { tabs[it]?.stack?.activePageContainer() }

    init {
        activity.onBackPressedDispatcher.addCallback(firstTabBackCallback)
    }

    private fun mount(id: String): Tab? {
        val slot = find("bn-tab-" + id) as? ViewGroup ?: return null
        val manager = nearestFragmentManager(root, activity) ?: return null
        val host = BakeTabFragment().apply { arguments = Bundle().apply { putString("tab", id) } }
        val tab = Tab(host)
        tab.stack = BakeScreenStack(activity, root, find, popped, entered, templates, { page ->
            tab.page = page
            if (active == id) show(page ?: find(host.rootKey))
            syncBackCallback()
        }, host, onTabBarHostChanged = { hostView ->
            if (active == id) onTabBarHostChanged(hostView)
        }, isActive = { active == id }, onStackChanged = ::syncBackCallback, onSyncPageHeader = onSyncPageHeader,
            findWithin = findWithin, prevented = prevented)
        if (!host.mount(manager, slot, "bn-tab-" + id, onEnded = tab.stack::hostEnded)) return null
        host.onHidden = ::syncBackCallback
        if (tabs.isEmpty()) initialTab = id
        tabs[id] = tab
        return tab
    }

    fun call(args: List<Any?>): Any {
        val id = args.getOrNull(0) as? String ?: return false
        val action = args.getOrNull(1) as? String ?: return false
        if (action == "reset") {
            val tab = tabs.remove(id) ?: return Unit
            if (tabs.isEmpty()) initialTab = null
            if (active == id) {
                active = null
                show(null)
                onTabBarHostChanged(null)
            }
            tab.stack.dispose()
            syncBackCallback()
            return Unit
        }
        if (action == "deactivate") {
            if (active == id) {
                active = null
                onTabBarHostChanged(null)
            }
            syncBackCallback()
            return Unit
        }
        val known = tabs[id]
        if (known == null && action != "activate") return false
        // A tab whose fragment ended with the host's Fragment starts again at its first page.
        val tab = known?.takeIf { it.host.isAdded } ?: mount(id) ?: return false
        if (action == "activate") {
            for (other in tabs.values) other.host.isSelected = other === tab
            if (!tab.host.select()) return false
            active = id
            tab.host.fit()
            show(tab.page ?: find(tab.host.rootKey))
            tab.stack.syncTabBarOwnership()
            syncBackCallback()
            return Unit
        }
        val payload = args.getOrNull(2) as? Map<*, *> ?: emptyMap<String, Any>()
        val option = if (action == "preventDismiss") payload["on"] else payload["template"]
        val result = tab.stack.call(action, listOf(payload["key"], option, payload))
        syncBackCallback()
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
