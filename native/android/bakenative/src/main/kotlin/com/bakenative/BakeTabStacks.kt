package com.bakenative

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.activity.OnBackPressedCallback
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity

// A child FragmentManager keeps each tab's back stack separate. AndroidX sends
// system back only to the primary navigation fragment's child manager.
internal class BakeTabFragment : Fragment() {
    // Deliberately not saved. Restored fragments no longer have a JS owner.
    var attachedToRuntime = false
    val rootKey get() = "bn-root-" + requireArguments().getString("tab")
    private var parentView: ViewGroup? = null
    private val resize = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
    private val reattach = object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: View) {
            fit()
        }

        override fun onViewDetachedFromWindow(v: View) = Unit
    }

    internal fun fit() {
        val parent = parentView ?: return
        (view as? BakeView)?.applyFrame(0, 0, parent.width, parent.height)
    }

    override fun onViewCreated(view: View, state: Bundle?) {
        parentView = view.parent as? ViewGroup
        parentView?.addOnLayoutChangeListener(resize)
        view.addOnAttachStateChangeListener(reattach)
        fit()
    }

    override fun onDestroyView() {
        view?.removeOnAttachStateChangeListener(reattach)
        parentView?.removeOnLayoutChangeListener(resize)
        parentView = null
        super.onDestroyView()
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?) =
        BakeView(requireContext()).apply {
            id = View.generateViewId()
            // Until the first push, the tab root is a sibling underneath this empty host.
            // Only pages mounted inside the host should intercept taps over it.
            passesPointerThrough = true
        }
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
) {
    private val manager = activity.supportFragmentManager
    private class Tab(val host: BakeTabFragment) {
        lateinit var stack: BakeScreenStack
        var page: View? = null
    }
    private val tabs = mutableMapOf<String, Tab>()
    private var initialTab: String? = null
    private var active: String? = null
    private var previous: Fragment? = null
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
            !canPopActive()
    }

    fun popActive() {
        val id = active ?: return
        val tab = tabs[id] ?: return
        if (tab.stack.canPop()) tab.stack.call("pop", emptyList())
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
        if (!manager.isStateSaved && !manager.isDestroyed) {
            manager.fragments.filterIsInstance<BakeTabFragment>().filterNot { it.attachedToRuntime }.forEach {
                manager.beginTransaction().remove(it).commitNow()
            }
        }
    }

    private fun mount(id: String): Tab? {
        val container = find("bn-tab-" + id) as? ViewGroup ?: return null
        if (container.id == View.NO_ID) container.id = View.generateViewId()
        val host = BakeTabFragment().apply {
            attachedToRuntime = true
            arguments = Bundle().apply { putString("tab", id) }
        }
        if (tabs.isEmpty()) {
            previous = manager.primaryNavigationFragment
            initialTab = id
        }
        manager.beginTransaction().add(container.id, host, "bn-tab-" + id).commitNow()
        val tab = Tab(host)
        tab.stack = BakeScreenStack(activity, root, find, popped, entered, templates, { page ->
            tab.page = page
            if (active == id) show(page ?: find(host.rootKey))
            syncBackCallback()
        }, host.childFragmentManager, host, onTabBarHostChanged = { hostView ->
            if (active == id) onTabBarHostChanged(hostView)
        }, isActive = { active == id }, onStackChanged = ::syncBackCallback, onSyncPageHeader = onSyncPageHeader,
            findWithin = findWithin)
        tabs[id] = tab
        return tab
    }

    fun call(args: List<Any?>): Any {
        val id = args.getOrNull(0) as? String ?: return false
        val action = args.getOrNull(1) as? String ?: return false
        if (manager.isDestroyed) return false
        if (action == "reset") {
            val tab = tabs.remove(id) ?: return Unit
            if (tabs.isEmpty()) initialTab = null
            if (active == id) {
                active = null
                show(null)
                onTabBarHostChanged(null)
            }
            tab.stack.dispose()
            val tx = manager.beginTransaction().remove(tab.host)
            if (manager.primaryNavigationFragment === tab.host) tx.setPrimaryNavigationFragment(previous?.takeIf { it.isAdded })
            tx.commitNowAllowingStateLoss()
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
        if (manager.isStateSaved) return false
        val tab = tabs[id] ?: if (action == "activate") mount(id) ?: return false else return false
        if (action == "activate") {
            active = id
            manager.beginTransaction().setPrimaryNavigationFragment(tab.host).commitNow()
            tab.host.fit()
            show(tab.page ?: find(tab.host.rootKey))
            tab.stack.syncTabBarOwnership()
            syncBackCallback()
            return Unit
        }
        val payload = args.getOrNull(2) as? Map<*, *> ?: emptyMap<String, Any>()
        val result = tab.stack.call(action, listOf(payload["key"], payload["template"], payload))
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
